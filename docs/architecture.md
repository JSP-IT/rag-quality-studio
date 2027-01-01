# Architecture

RAG Quality Studio is one Node.js process: a Fastify server with a REST API under `/api/v1`, an SQLite database and
the React web interface as static files. It has no other services, no queue and no external dependencies at run time.

```text
 browser ── React web interface (dist/) ──┐
                                          │ /api/v1 (JSON, OpenAPI 3.1)
 scripts, CI ─────────────────────────────┤
                                          ▼
                                 Fastify server (server/src)
              ┌──────────────┬───────────┴───────────┬──────────────────┐
         routes/        services/runner         services/store       reports/
     (validation,     (worker pool per run)     (SQLite, node:sqlite)  (JSON, CSV, HTML)
      auth, CSRF)             │
                              ▼
                     adapters/ ── transport (SSRF guard, timeout, size limit) ──► RAG system / language model
                              │
                              ▼
                        eval/ (pure functions: retrieval, citations, abstention, summary, comparison)
```

## Layers

| Path | Responsibility |
|---|---|
| `server/src/domain` | The data model shared with the web interface (`types.ts`, types only) and the validation of every API body (`validation.ts`, zod) |
| `server/src/eval` | The metrics as **pure functions**: retrieval (`retrieval.ts`), citation checks (`citations.ts`), abstention detection (`abstention.ts`), the run summary (`aggregate.ts`), baseline-versus-candidate comparison (`compare.ts`) and the verdict by the acceptance criteria (`gate.ts`). A lint rule forbids imports of the database, the network, adapters or the server here, so the figures depend only on their inputs |
| `server/src/adapters` | Turning a question into a response: the REST adapter (`rest.ts`: request template, `mapping.ts`: response mapping, `json-path.ts`), the fixture adapter, the OpenAI-compatible language-model client (`judge.ts`) and the guarded HTTP transport (`transport.ts`) |
| `server/src/security` | The SSRF guard (`ssrf.ts`), credential encryption (`crypto.ts`), redaction of secrets from texts (`redact.ts`), passwords, the limit of attempts, sessions (`sessions.ts`), who may do what (`access.ts`, with the levels in `domain/roles.ts`) and single sign-on (`oidc.ts`: openid-client for signing in, jose for the provider's logout tokens) |
| `server/src/db` | Opening the SQLite file, the schema migrations and transactions |
| `server/src/services` | The repository (`store.ts`), people (`people.ts`), tokens of programs (`tokens.ts`), the audit log (`audit.ts`), the run executor (`runner.ts`), the judging of runs (`verdicts.ts`), the demo, CSV, dataset and installation import and export, and the sample files |
| `server/src/reports` | The downloadable reports and their texts in English and Finnish |
| `server/src/routes` | The HTTP API; `openapi.ts` describes it. `sso.ts` has the addresses of single sign-on under `/auth/oidc`, which are for the browser and the provider and not a part of the API |
| `src` | The web interface: pages, components, the API client and the texts (`src/i18n`) |

## A run

1. `POST /api/v1/runs` validates the request and stores a **snapshot**: the endpoint settings of that moment (without
   the credential and without a fixture body) and one pending result per question, with the question text, kind and
   expected sources copied. Later edits of the dataset or the endpoint do not change finished runs.
2. The runner works through the questions with a small worker pool (`concurrency`, 1–8). For each question the
   adapter returns a response or throws an `AdapterError`; the error message is redacted and stored with its code.
3. The pure functions score each response: retrieval metrics for answerable questions, citation and abstention
   checks for every question with a response. If the run uses a language model, it scores answered, answerable
   questions; its verdict is stored separately.
4. When every question is done the summary is computed and stored with the run. In the same transaction a completed run is judged
   by the acceptance criteria of its dataset and endpoint against their approved baseline, and the verdict is stored with a copy of
   the criteria. A server restart marks runs that
   were in progress as failed.

Comparisons are computed on request from the stored results of two finished runs of the same dataset.

## Data model

SQLite tables: `installation` (the installation id), `datasets`, `questions`, `endpoints` (settings as JSON, the
encrypted credential apart), `judges`, `runs` (with the endpoint snapshot and the summary as JSON), `run_results`, `people`, `sessions` and
`program_tokens` (hashes of the tokens), `criteria` (one row for a dataset and an endpoint), `baselines` (the approvals, at most one in
force for a dataset and an endpoint), `idempotency_keys` and `audit_log` (a trigger refuses changes).
Every record has a random UUID, a `version` that grows with each change (the API's `ETag` and `If-Match`) and
creation and change times. Deleting a dataset deletes its runs; deleting an endpoint or a language model keeps its
runs and their snapshots. A run with an approval in force, its dataset and its endpoint cannot be deleted before the approval is
taken away.

## API conventions

- `/api/v1`, JSON, described by OpenAPI 3.1 at `/api/v1/openapi.json` (also committed as
  [api/openapi.json](../api/openapi.json) and linted with vacuum in CI).
- Errors: `{"error": "<stable code>", "message": "<text in the Accept-Language language>", "issues": [...]}`.
- Lists: `{"items": [...], "nextCursor": "..."}`, `limit` up to 200, opaque cursors.
- Optimistic concurrency: `ETag: "<version>"`; `If-Match` on `PUT` and `DELETE` gives `412 version_mismatch` when
  the record changed.
- Authentication: `Authorization: Bearer` with a token of a program or `ADMIN_TOKEN`, or the session cookie; non-`GET` requests from the browser need
  `X-Requested-With: rag-quality-studio`.
- Single sign-on keeps nothing on the server while the person is at the provider: `state`, `nonce`, the PKCE verifier and the
  page to return to are in an encrypted cookie for ten minutes. After it the person has an ordinary session. The ID token is kept
  with the session for signing out, and its `sid` for the provider's logout tokens.
- Every route is registered with the right it needs (`needs('read' | 'work' | 'audit' | 'admin' | 'signedIn' | 'public')`); the
  server does not start with a route that has none. A change and its entry in the audit log are written in one transaction
  (`ctx.record`).
- `GET /api/v1/summary` (`routes/summary.ts`) is the only address that another origin can be allowed to read (`SUMMARY_ORIGIN`).

## Web interface

React 19 without a router or state library: hash-based addresses (`#/runs/<id>`), one small `fetch` client
(`src/api.ts`) and a hook that loads data per page. Retrieval, citations, abstention and the subjective section are
separate parts of every run page, as in the reports. Labels of metrics and outcomes come from the same module as the
reports (`server/src/reports/labels.ts`), so the page and the downloaded files use the same words.

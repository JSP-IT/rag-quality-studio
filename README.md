# RAG Quality Studio

[![CI](https://github.com/JSP-IT/rag-quality-studio/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/JSP-IT/rag-quality-studio/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/JSP-IT/rag-quality-studio)](https://github.com/JSP-IT/rag-quality-studio/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node.js 24](https://img.shields.io/badge/Node.js-24-5fa04e)
![TypeScript](https://img.shields.io/badge/TypeScript-6-3178c6)
![React 19](https://img.shields.io/badge/React-19-149eca)
![Fastify 5](https://img.shields.io/badge/Fastify-5-000000)

Self-hosted evaluation of **retrieval quality and citation behaviour** in an existing RAG (retrieval-augmented
generation) system. Write down the questions people ask and the **sources a good answer relies on**, point the studio
at your system's API, and it measures whether the system **retrieves** those sources (**recall@k**, **MRR**,
precision@k, hit rate, nDCG), whether the answer **cites** them correctly (malformed, not retrieved, not expected,
missing), and whether it **declines** the questions it should not answer. Run the same dataset against a **baseline**
and a **candidate** (a new embedding model, chunking, reranker or prompt) and see exactly **which questions
regressed**. Reports download as **JSON, CSV and a self-contained HTML page**. The interface is in **English and
Finnish** (*RAG-laadunvarmistus*), in light and dark. Alone on your own computer you need no account; for a team, people **sign in** as
viewers, auditors, operators or administrators, and an **audit log** tells who did what.

Everything stays on your own server: one Node.js process with an SQLite file, no external services and no telemetry.
Endpoint credentials are encrypted at rest and never shown again. Scoring answers with a language model is
**optional, off by default** and clearly labelled as subjective.

> **What the scores do not prove.** The figures compare the system's behaviour with the expected sources and
> abstentions recorded in your dataset. They do **not** prove that any answer is factually accurate, complete or
> safe: an answer can cite the right source and still misstate it, and a dataset can be wrong or incomplete. Use the
> studio to catch regressions and compare configurations, and keep reading the answers.

![Baseline versus candidate: five regressed and three improved questions, with the aggregate retrieval metrics](docs/screenshots/comparison.png)

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Quick start](#quick-start)
- [Using the studio](#using-the-studio)
- [Metrics](#metrics)
- [Connecting your RAG system](#connecting-your-rag-system)
- [Optional answer evaluation with a language model](#optional-answer-evaluation-with-a-language-model)
- [Reports, exports and backups](#reports-exports-and-backups)
- [Demo and sample files](#demo-and-sample-files)
- [People and levels](#people-and-levels)
- [Configuration](#configuration)
- [Deployment](#deployment)
- [API](#api)
- [Interoperability](#interoperability)
- [Development](#development)
- [Security](#security)
- [License](#license)

## Features

- **Datasets** of questions with their **expected source ids**, optional **graded relevance** (1–3), reference
  answers, tags and notes. Questions the system **should decline** are part of the same dataset. Create and edit them
  in the browser, or import and export **JSON** and **CSV** (English or Finnish column names).
- **REST adapter** for any JSON API: URL, method, a JSON **request template** with placeholders, a **response
  mapping** (JSONPath subset) for the retrieved ids, ranks, scores, the answer, the cited ids and a declined flag,
  and a **stored credential** for the authentication header. **Test the endpoint** shows exactly what is read from a
  response.
- **Fixture adapter** with recorded responses, for tests, CI, demos and systems you cannot call directly.
- **Retrieval metrics:** recall@k, precision@k, hit rate@k, MRR and graded nDCG@k for the k values you choose.
- **Citation checks:** malformed ids (against the dataset's id pattern), citations that were not retrieved, that are
  not expected, answers without citations and expected sources left uncited.
- **Abstention checks:** deterministic detection by the response's flag, empty citations or a phrase list, with
  correctly declined, missed and false abstentions, precision, recall and accuracy.
- **Baseline versus candidate:** per-question changes with reasons (“first relevant source ranked lower”, “recall@3
  down”, “more citation issues”, “abstention now wrong”, “request now fails”), regressions highlighted in words and
  colour, and every aggregate metric with its direction.
- **Acceptance criteria:** lowest recall, hit rate, MRR and citation figures, the most failed requests, the largest fall from an
  **approved baseline**, and **critical questions** that may not fail or get worse. Each run gets a verdict, *passed*, *failed* or *not
  judged*, with the reasons in plain words. A person approves the baseline, so a slow decline cannot hide behind the latest run,
  and can accept a failed run knowingly. A verdict does not prove that the answers are right.
- **Run history** with the endpoint settings each run used, progress and cancellation.
- **Reports** in JSON, CSV (each language's spreadsheet convention) and a **self-contained, printable HTML** page,
  with retrieval, citations, abstention and the optional model-based scores in separate sections.
- **Optional, subjective answer evaluation** through any OpenAI-compatible chat completions endpoint, only when the
  server allows it, the dataset authorises it and a run asks for it.
- **People and levels:** no sign-in on your own computer until you want it; then email and password, four levels (viewer,
  auditor, operator, administrator) and an **audit log** that nobody can change through the application.
- **Security first:** SSRF protection checked at connect time, time and size limits, encrypted credentials, CSRF and
  DNS rebinding protection, a strict Content-Security-Policy, localhost by default.
- **Demo** with an invented company, two simulated systems and finished runs, in the language you use.
- **English and Finnish**; light, dark or the device's theme; keyboard accessible (WCAG 2.2 AA checked with axe in both themes).

## Screenshots

| | |
|---|---|
| ![The questions of a comparison with their changes](docs/screenshots/comparison-questions.png) | ![A run with its retrieval metrics](docs/screenshots/run.png) |
| Which questions regressed and why, the baseline and candidate values side by side | A run: retrieval quality per k, MRR, then citations, abstention and the optional subjective section |
| ![The questions of a run with one opened](docs/screenshots/run-questions.png) | ![A dataset with its questions](docs/screenshots/dataset.png) |
| Every question of a run; opened, the retrieved sources with the expected ones marked, the answer and its citations | A dataset: questions, expected sources with grades, and questions that should be declined |
| ![A REST endpoint's request and response mapping](docs/screenshots/endpoint.png) | ![The overview](docs/screenshots/overview.png) |
| A REST endpoint: request template, credential header and response mapping | The overview with the demo and the latest runs |
| ![The comparison in the dark theme](docs/screenshots/comparison-dark.png) | ![A run in the dark theme](docs/screenshots/run-dark.png) |
| The dark theme | A run in the dark theme |
| ![The comparison in Finnish](docs/screenshots/fi/comparison.png) | ![The questions of a comparison in Finnish](docs/screenshots/fi/comparison-questions.png) |
| RAG-laadunvarmistus: the interface in Finnish | The same comparison in Finnish |

Every screenshot has a Finnish twin with the same name in [docs/screenshots/fi](docs/screenshots/fi).

## Quick start

**With Docker:**

```bash
echo "SECRET_KEY=$(openssl rand -base64 32)" > .env   # needed to store endpoint credentials
docker compose up -d --build
```

Open http://localhost:8080 (set `PORT=9000` to use another port). The port is published on 127.0.0.1 only. A
ready-made image is published for every release:

```bash
docker run -d -p 127.0.0.1:8080:8080 -v rqs-data:/data --read-only --tmpfs /tmp \
  -e SECRET_KEY="$(openssl rand -base64 32)" ghcr.io/jsp-it/rag-quality-studio:0.1
```

Keep the `SECRET_KEY` you use: without the same key the stored credentials cannot be read.

**From a release:** download `rag-quality-studio-v0.3.0.tar.gz` (or `.zip`) from the
[releases](https://github.com/JSP-IT/rag-quality-studio/releases), check it against `SHA256SUMS`, then:

```bash
npm ci --omit=dev --workspace=server
SECRET_KEY=... npm start          # http://127.0.0.1:8080
```

**From source** (Node.js 24 or later):

```bash
npm ci
npm run build
npm start                          # http://127.0.0.1:8080
```

Choose **Load demo** on the overview to see a finished comparison. Nobody signs in yet: that begins when you make the
first administrator under **People** (see [People and levels](#people-and-levels)).

## Using the studio

1. **Datasets → New dataset.** Add questions. For each answerable question list the **source ids** a good answer
   relies on, in the form your system returns them (a document id, a section anchor, a chunk id); give the most
   relevant ones grade 3 if you want graded nDCG. Add questions the system **should decline** (out of scope,
   personal data, things the sources do not cover) with the kind *should be declined*. Or import a CSV or JSON file.
2. **Endpoints → New endpoint.** Choose **REST API**, enter the URL and adjust the request template and the response
   mapping to your API, or keep the defaults if your system implements the
   [native contract](docs/integration-contract.md). Store the API key as the **credential**. Set how a declined
   answer is recognised. Use **Test the endpoint** to check the mapping.
3. **Runs → New run.** Pick the dataset, the endpoint, a label and the k values. The run sends every question and
   scores the responses; the run page shows the progress.
4. Read the run: retrieval, citations, abstention and operations are separate sections, and every question opens to
   show what was retrieved, what was cited and why it was flagged.
5. After changing your system, run the same dataset again and **compare** the two runs (select both on the Runs page).
   Download the HTML report to share it.
6. To watch the quality over time, open a good run and choose **Approve this run as the baseline**, set the **acceptance criteria** on the
   same page, and mark the questions that must always work as **critical** in the dataset. Every new run of the same dataset and
   endpoint is then judged when it finishes: see [docs/metrics.md](docs/metrics.md#acceptance-criteria-and-the-verdict).

## Metrics

| Section | Figures |
|---|---|
| 1. Retrieval quality | Recall@k = relevant in top k ÷ all relevant; precision@k = relevant in top k ÷ k; hit rate@k; MRR = mean of 1 ÷ rank of the first relevant source (0 when none); nDCG@k with gain 2^grade − 1 and discount log2(rank + 1) |
| 2. Citation checks | Malformed, not retrieved and not expected citations, answers without citations, expected sources not cited; cited sources that are expected and that were retrieved |
| 3. Abstention checks | Correctly declined, should have declined, declined wrongly; abstention precision, recall and accuracy |
| 4. Answer evaluation (subjective, model-based) | Optional mean score 1–5 from a language model, never mixed with the figures above |
| Operations | Failed requests with error codes, median and 95th percentile latency |
| Verdict | Passed, failed or not judged by the [acceptance criteria](docs/metrics.md#acceptance-criteria-and-the-verdict) of the dataset and the endpoint, if they have any |

Abstention questions have no retrieval metrics; a failed request counts as retrieving nothing. The formulas, edge
cases, a worked example and the comparison rules are in [docs/metrics.md](docs/metrics.md).

## Connecting your RAG system

- **Any JSON API** works through the REST adapter's request template and response mapping. Placeholders:
  `{{question}}`, `{{questionId}}`, `{{questionRef}}`, `{{topK}}`, `{{language}}`. The template is parsed before the
  question is inserted, so a question cannot break the request. See [docs/adapters.md](docs/adapters.md).
- **The native contract** `rag-evaluation/1` is a small, generic request and response shape that works with the
  default settings. If you build an evaluation endpoint for your system, implement this one:
  [docs/integration-contract.md](docs/integration-contract.md).
- **Recorded responses** go into a fixture document (`rag-quality-studio-fixture`), matched by question ref or text,
  with simulated timeouts and errors for testing.

Private and local network addresses are refused unless you allow them (`ALLOW_PRIVATE_NETWORKS` or
`ENDPOINT_ALLOW_LIST`), so a RAG system on your own network needs one of those settings.

## Optional answer evaluation with a language model

Deterministic checks cannot tell whether an answer is right. If you want an additional opinion, the studio can ask a
language model to score each answered question from 1 to 5 against the reference answer. It is off unless **all
three** are true: the server sets `JUDGE_ENABLED=true`, the **dataset explicitly authorises** sending its questions,
reference answers and the system's answers to a model, and the **run names** a configured model. Any
OpenAI-compatible chat completions endpoint works; no vendor is built in. The scores are shown in their own section
labelled **subjective, model-based**, and never decide whether a question regressed.

## Reports, exports and backups

- **Run and comparison reports:** JSON (`rag-quality-studio-run-report`, `rag-quality-studio-comparison-report`), CSV
  and HTML in English or Finnish. The HTML report is one light, printable page with no scripts or external files,
  and it repeats the notice that the figures do not prove factual accuracy.
- **Datasets:** JSON (`rag-quality-studio-dataset`) and CSV, in and out.
- **Backup:** Settings → Export everything writes the whole installation (`rag-quality-studio-export`) without
  credentials; it can be imported into an empty installation, all or nothing, keeping every id.

Formats: [docs/export-formats.md](docs/export-formats.md).

## Demo and sample files

**Load demo** creates, in the language you are using, an invented staff handbook dataset of *Northbay Facilities
Ltd* (*Pohjoislahti Kiinteistöpalvelut Oy* in Finnish) with twelve questions, three of which should be declined, two
fixture endpoints that play a baseline (hybrid search) and a candidate (reranker), and both runs. The candidate has a
better MRR but five regressed questions: a source ranked lower, citations of sources it did not retrieve or that are
not expected, a malformed id, a timeout and a question it should have declined. Loading it again replaces it, and
**Remove demo** deletes it. The candidate's endpoint has acceptance criteria and one question is marked as critical, so the run of the
candidate shows a *failed* verdict with its reasons.

[samples/](samples) has the same data as files, in English and Finnish: `dataset-*.json`, `questions-*.csv` and the
two fixtures `fixture-baseline-*.json` and `fixture-candidate-*.json`.

## People and levels

On your own computer the studio works without signing in. **Signing in begins when you make the first administrator**
under *People* with the setup code that the server wrote to its log (`docker compose logs app`), or from the first start if
you set `SETUP_CODE` or `ADMIN_TOKEN`. After that everybody signs in with an email address and a password, and
administrators add the others.

| Level | May |
|---|---|
| Viewer | Read datasets, endpoints (without credentials), runs, comparisons and reports |
| Auditor | The same, and also the audit log, the people and the server settings. Changes nothing |
| Operator | Also make and change datasets, start and cancel runs, set acceptance criteria, approve baselines, and delete their own work |
| Administrator | Everything: also endpoints, credentials, language models, backup, the demo and people |

The whole table, a forgotten password, the audit log, updating from version 0.1 and sharing the language and the theme with
other applications: [docs/people-and-levels.md](docs/people-and-levels.md).

**Programs** use the API with tokens of their own, which have a level, an expiry and a name in the audit log
([Tokens of programs](docs/people-and-levels.md#tokens-of-programs)).

**Single sign-on** with an OpenID Connect provider, such as Keycloak, is optional. The provider then decides who gets in and with
which level, beside the passwords or instead of them: [docs/single-sign-on.md](docs/single-sign-on.md).

## Configuration

All settings are environment variables. Secrets can also come from a file (`NAME_FILE`).

| Variable | Default | Meaning |
|---|---|---|
| `HOST` | `127.0.0.1` (`0.0.0.0` in the image) | Address to listen on |
| `PORT` | `8080` | Port |
| `DATABASE_PATH` | `.local/rag-quality-studio.db` in the working directory (`server/` with the npm scripts); `/data/rag-quality-studio.db` when `NODE_ENV=production` | The SQLite file (`:memory:` for tests) |
| `SECRET_KEY` / `SECRET_KEY_FILE` | none | 32 bytes as base64 (`openssl rand -base64 32`) or 64 hex characters. Encrypts stored credentials; without it credentials cannot be stored |
| `ADMIN_TOKEN` / `ADMIN_TOKEN_FILE` | none | At least 16 characters. A bearer token with the rights of an administrator. For programs, [tokens of their own](docs/people-and-levels.md#tokens-of-programs) are better. When set, everybody signs in; people use the token itself until the first administrator has been made |
| `SETUP_CODE` / `SETUP_CODE_FILE` | made at start and written to the log | At least 8 characters. The code for making the first administrator. When set, everybody signs in from the first start, and the code is not logged |
| `AUDIT_RETENTION_DAYS` | `365` | How long the audit log is kept, 1–3650 days |
| `TRUST_PROXY` | `false` | `true` when exactly one reverse proxy is in front: the limit of sign-in attempts and the audit log then use the person's own address |
| `PUBLIC_URL` | none | The address people use, such as `https://rag-quality.example.com`; its host is accepted |
| `OIDC_ISSUER` | none | The address of an OpenID Connect provider, such as `https://auth.example.com/realms/example`. Turns [single sign-on](docs/single-sign-on.md) on; needs `PUBLIC_URL` and the two next settings |
| `OIDC_CLIENT_ID` | none | The studio's client id at the provider |
| `OIDC_CLIENT_SECRET` / `OIDC_CLIENT_SECRET_FILE` | none | The client's secret |
| `OIDC_PROVIDER_NAME` | none | The name on the sign-in button; without it the button says *single sign-on* |
| `AUTH_LOCAL_LOGIN` | `true` | `false` turns passwords off, so that single sign-on is the only way in. No effect without `OIDC_ISSUER` |
| `OIDC_ALLOW_HTTP` | `false` | Accepts an `http` address of the provider elsewhere than on this computer |
| `ALLOWED_HOSTS` | none | Comma-separated host names the server answers to (instead of `PUBLIC_URL`'s host) |
| `COOKIE_SECURE` | `false` | `true` behind HTTPS |
| `ALLOW_PRIVATE_NETWORKS` | `false` | Allows endpoints on private and loopback addresses; never metadata or link-local |
| `ENDPOINT_ALLOW_LIST` | none | Comma-separated host names, `*.suffixes` and CIDR ranges that endpoints may use |
| `MAX_TIMEOUT_MS` | `120000` | Upper limit of an endpoint's timeout |
| `MAX_RESPONSE_BYTES` | `5242880` | Upper limit of an endpoint's response size |
| `SUMMARY_ORIGIN` | none | One origin, such as `https://workbench.example.com`, whose start page may read the [summary figures](#summary-for-a-start-page) in the browser |
| `JUDGE_ENABLED` | `false` | Allows the optional model-based answer evaluation |
| `CLIENT_DIR` | `../dist` | The built web interface (empty for API only) |
| `LOG_LEVEL` | `info` in production | `debug`, `info`, `warn`, `error` |

The server refuses to start with an invalid setting and lists every problem.

## Deployment

- **Default: localhost only.** The server binds to 127.0.0.1, and `compose.yaml` publishes the container's port on
  127.0.0.1. On a workstation that is all you need.
- **For a team,** put it behind a reverse proxy with HTTPS and set `SETUP_CODE`, `PUBLIC_URL`,
  `COOKIE_SECURE=true` and `TRUST_PROXY=true`, then make the first administrator. Until someone has to sign in, anyone who
  can reach the port can use the studio and its stored credentials; the server warns about this at start.
- Back up the `/data` volume and keep `SECRET_KEY` safe.
- The image (`ghcr.io/jsp-it/rag-quality-studio:<version>`, `linux/amd64` and `linux/arm64`) runs as an unprivileged
  user, works with a read-only root filesystem and has a health check (`/healthz`).

Caddy and nginx examples and a checklist are in [docs/security.md](docs/security.md#deployment-checklist).

## API

The web interface uses the same REST API that scripts and CI pipelines can use, under `/api/v1`, described by
**OpenAPI 3.1** at `/api/v1/openapi.json` (also in [api/openapi.json](api/openapi.json)).

| Resource | Operations |
|---|---|
| `/datasets`, `/datasets/{id}`, `/datasets/import`, `/datasets/{id}/export` | List, create, read, update, delete, import and export datasets |
| `/datasets/{id}/questions`, `/datasets/{id}/questions/import`, `/questions/{id}` | Questions, CSV import |
| `/endpoints`, `/endpoints/{id}`, `/endpoints/{id}/secret`, `/endpoints/{id}/test` | Endpoints, write-only credentials, test call |
| `/runs`, `/runs/{id}`, `/runs/{id}/results`, `/runs/{id}/cancel`, `/runs/{id}/report` | Start, follow, cancel and report runs |
| `/runs/{id}/verdict`, `/runs/{id}/acceptance` | The verdict of a run by the acceptance criteria, and accepting a failed run |
| `/datasets/{id}/criteria/{endpointId}` | The acceptance criteria of a dataset and an endpoint |
| `/baselines`, `/baselines/{id}` | The approved baselines, `?datasetId=` and `&endpointId=` for one pair |
| `/comparisons`, `/comparisons/report` | Baseline versus candidate |
| `/judges`, `/judges/{id}`, `/judges/{id}/secret` | Language models for the optional evaluation |
| `/people`, `/people/{id}`, `/people/{id}/password`, `/me/password` | People, levels and passwords |
| `/tokens`, `/tokens/{id}` | Tokens of programs |
| `/audit`, `/settings` | The audit log and the server settings, without secrets |
| `/summary` | A few figures for a start page |
| `/demo`, `/export`, `/import`, `/info`, `/setup`, `/session` | Demo, backup, server information, the first administrator, sign-in |

For example, a CI job with an operator's token can start a run and fail when it does not meet the acceptance criteria. With the `Idempotency-Key` the job can be
repeated without starting a second run:

```bash
curl -fsS -H "Authorization: Bearer $RQS_TOKEN" -H 'Content-Type: application/json' -H "Idempotency-Key: nightly-$BUILD_ID" \
  -d '{"datasetId":"…","endpointId":"…","label":"nightly"}' https://rag-quality.example.com/api/v1/runs
curl -fsS -H "Authorization: Bearer $RQS_TOKEN" \
  "https://rag-quality.example.com/api/v1/runs/$RUN_ID/verdict" | jq -e '.status == "passed"'   # when runStatus is "completed"
```

### Summary for a start page

`GET /api/v1/summary` gives a few numbers for the start page of
[AI Security Workbench](https://github.com/JSP-IT/ai-security-workbench), each with the page here that shows the same things. Every
level may read it, and it changes nothing:

```json
{
  "version": 1,
  "items": [
    { "key": "runs.running", "value": 0, "unit": "count", "attention": false, "path": "/#/runs?show=running" },
    { "key": "quality.hit", "value": 88.9, "unit": "percent", "attention": false, "path": "/#/runs/…" },
    { "key": "questions.regressed", "value": 2, "unit": "count", "of": 12, "attention": true, "path": "/#/compare?baseline=…&candidate=…" },
    { "key": "verdict.failed", "value": 1, "unit": "count", "attention": true, "path": "/#/runs?show=failed" }
  ],
  "keys": [{ "key": "programToken", "name": "Nightly check", "expiresOn": "2027-03-27", "path": "/#/people" }]
}
```

- `runs.running`: queued and running runs.
- `quality.hit`: the **hit rate at the largest k** of the latest completed run, as a percentage. Left out when the run has no answerable
  questions.
- `questions.regressed`: questions of the latest completed run that are worse than in the approved baseline of its dataset and
  endpoint, or than in the completed run before it when nothing has been approved. Left out when there is nothing to compare with.
- `verdict.failed`: datasets and endpoints whose latest completed run failed its acceptance criteria and nobody has accepted it.
- `keys`: when the tokens of programs end, only for administrators. Never a token or a part of one.

The demo is counted like everything else until it is removed. To let the start page ask in the browser, set `SUMMARY_ORIGIN`: see
[docs/security.md](docs/security.md#the-summary-for-another-origin).

## Interoperability

RAG Quality Studio adopts areas 1, 2, 3, 4, 7, 8, 9 and 10 of the
[JSP-IT application interoperability standard](https://github.com/JSP-IT-Solutions-Group/.github/blob/main/docs/interoperability/README.md),
version **1.0.0**. It sends **no events or webhooks** (area 5)
and accepts an `Idempotency-Key` (area 6) only for starting a run: loading the demo again replaces it and imports are all or
nothing, so those can be repeated safely, but creating another record twice creates two.

| Area | In RAG Quality Studio | Tests |
|---|---|---|
| 1. Independent deployment | One process with its own SQLite file, no other service needed; secrets also from files (`SECRET_KEY_FILE`, `ADMIN_TOKEN_FILE`, `SETUP_CODE_FILE`, `OIDC_CLIENT_SECRET_FILE`); a `linux/amd64` and `linux/arm64` image with OCI labels, a release archive and running from source | The Docker smoke test and the arm64 build in CI; `server/test/api.test.ts`: *serves health, info and the OpenAPI document* |
| 2. REST APIs | `/api/v1`, OpenAPI 3.1 at `/api/v1/openapi.json` linted with vacuum (warnings fail); errors as `{"error", "message", "issues"}` with stable codes and messages in the `Accept-Language` language; cursor paging; `ETag` and `If-Match` with `412`; bearer authentication | `server/test/openapi.test.ts` (*is committed as api/openapi.json*, *has examples that validate against their schemas*, *matches the responses of the running app*); `server/test/api.test.ts`: *answers errors with a stable code and a translated message*, *creates, pages, versions and deletes*; the *OpenAPI lint* CI job |
| 3. Identifiers | App id `rag-quality-studio`; a random installation id (`/api/v1/info`); every record has a random UUID and a version; the backup keeps ids | `server/test/api.test.ts`: *creates, pages, versions and deletes*, *round-trips the whole installation and refuses a non-empty target* |
| 4. Signing in | Optional single sign-on with OpenID Connect: authorization code with PKCE, `state` and `nonce`; levels from the claim `resource_access.<client id>.roles`; signing out at the provider and from the provider (back-channel logout). Without it the studio has its own accounts ([docs/single-sign-on.md](docs/single-sign-on.md)) | `server/test/sso.test.ts`; `e2e/sso.spec.ts` (the button and the pages without a provider); `e2e/keycloak.mjs` against a real Keycloak, run by hand |
| 7. Data import and export | Versioned envelopes (`format`, `formatVersion`, `app`, `appVersion`) for datasets, fixtures, the installation export and reports; newer versions and unknown formats refused; checked completely before writing; CSV in each language's convention with formula protection ([docs/export-formats.md](docs/export-formats.md)) | `server/test/api.test.ts`: *exports and imports datasets as JSON and CSV*, *round-trips the whole installation and refuses a non-empty target*; `server/test/samples.test.ts` |
| 8. Finnish and English | Every page, message, error, CSV heading and report in both languages; `lang` follows the choice; numbers and dates with `Intl` | `test/i18n.test.ts` (the same keys and placeholders, also in the report texts); `e2e`: *works in Finnish* and the accessibility checks in both languages |
| 9. Accessibility and user interface | WCAG 2.2 AA as the target, in light and dark; keyboard operation, skip link, labelled controls, status messages for screen readers; regressions marked in words, not only colour | `e2e`: *has no accessibility violations* (axe-core, WCAG 2.0/2.1 A and AA and 2.2 AA, on every page in both themes and languages), *the HTML reports have no accessibility violations*, *works with the keyboard* |
| 10. Security, privacy and tenant isolation | One team per installation; localhost by default; people with four levels and an audit log, tokens of programs with a level and an expiry, `HttpOnly` `SameSite=Strict` sessions, CSRF header, host check; encrypted, write-only credentials; SSRF guard at connect time; limits; strict CSP; untrusted input validated and escaped; datasets sent only to the chosen endpoint, and to a model only with explicit authorisation | `server/test/security.test.ts`, `server/test/transport.test.ts`; `server/test/api.test.ts`: *never returns, logs or exports a stored credential*, *refuses changes without the CSRF header and unknown host names*, *requires the admin token when it is set*; `server/test/people.test.ts`: *gives … exactly its own rights* (every endpoint for every level, as a person and as a program); `server/test/tokens.test.ts`; `e2e`: untrusted text stays text in the page and the HTML report |

The automated accessibility check is not an audit.

## Development

Requirements: Node.js 24 or later.

```bash
npm ci
npm run dev:server   # the API on http://127.0.0.1:8080 (development database in server/.local/)
npm run dev          # the web interface with hot reload, proxying /api to the server
npm run lint         # ESLint
npm run typecheck    # TypeScript, web interface and server
npm test             # Vitest: metrics, citations, abstention, comparisons, verdicts, adapters, SSRF, transport, API, OpenAPI, samples, translations
npm run build        # the web interface in dist/ and the server in server/dist/
npm run test:e2e     # Playwright against the built app on port 3312 (E2E_PORT): workflows, Finnish, keyboard, axe
npm run licenses     # licence check of production dependencies
npm run openapi      # rewrite api/openapi.json after an API change
npm run samples      # rewrite samples/ after a demo change
node scripts/screenshots.mjs   # the README screenshots and their Finnish twins (after npm run build)
```

The browser tests use Chromium from `npx playwright install chromium`, or an installed browser with
`E2E_CHANNEL=msedge` or `E2E_CHANNEL=chrome`; `E2E_BASE_URL` tests a running copy such as the Docker image. The OpenAPI
document is linted with [vacuum](https://github.com/daveshanley/vacuum) and the ruleset in
[api/vacuum-ruleset.yaml](api/vacuum-ruleset.yaml).

Layout: `server/src/eval` (the metrics, pure functions), `server/src/adapters` (REST, fixture, language model,
guarded transport), `server/src/security`, `server/src/services` (storage, runner, demo, import and export),
`server/src/reports`, `server/src/routes`, `src` (the web interface). See [docs/architecture.md](docs/architecture.md).

## Security

- Localhost by default; people sign in for anything wider, ideally behind HTTPS. Passwords are stored as scrypt hashes, and
  the server checks the level of every request.
- Credentials encrypted with AES-256-GCM, never returned, logged, exported or put into reports.
- Outgoing requests: only `http`/`https`, private, loopback, link-local and metadata addresses refused after name
  resolution (configurable), no redirects, time and size limits.
- Every input is untrusted: validated on the server, rendered as text, escaped in reports, formula-protected in CSV.
- A strict Content-Security-Policy without inline scripts or styles, `X-Frame-Options: DENY`, `nosniff`,
  `Referrer-Policy: no-referrer`.

Details: [docs/security.md](docs/security.md). Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE). The licences of the dependencies were reviewed before release; see
[docs/dependency-licenses.md](docs/dependency-licenses.md).

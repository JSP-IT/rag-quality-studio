# Changelog

All notable changes to this project are documented in this file. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.0] - 2027-01-01

### Added

- **Acceptance criteria** for a dataset and an endpoint: the lowest recall@k, hit rate@k, MRR and citation figures, the largest share of
  failed requests, the largest fall from an approved baseline, the most questions that may get worse, and no failed or worse
  critical questions. All are optional. A run is judged when it finishes: *passed*, *failed* or *not judged*, with the reasons. The
  verdict is stored with a copy of the criteria, so later changes do not change it. It is shown on the pages and in the reports. See
  [docs/metrics.md](docs/metrics.md#acceptance-criteria-and-the-verdict).
- **Approved baselines:** a person approves a completed run as the baseline of its dataset and endpoint, with a comment. Earlier
  approvals stay as history, and a run that is an approved baseline cannot be deleted by accident.
- **Critical questions**, also in the JSON and CSV files of a dataset.
- A person can **accept a failed run** in spite of its verdict, with a comment. The verdict stays as it is.
- `GET /api/v1/summary`: a few figures for the start page of AI Security Workbench, such as questions that got worse and runs that failed
  their criteria. `SUMMARY_ORIGIN` lets the pages of that one origin read it in the browser; it is off by default. See
  [docs/security.md](docs/security.md#the-summary-for-another-origin).
- The runs page can show only the runs in progress, or the latest runs that did not meet the criteria.
- In the API: `/baselines`, `/datasets/{id}/criteria/{endpointId}`, `/runs/{id}/verdict` and `/runs/{id}/acceptance`, and new fields
  in runs, results and comparisons.

### Fixed

- *Export everything* leaves out the runs that people have made of the demo dataset. An export with such a run could not be imported.

### Security

- The library that matches file names is updated to a version without a known fault, with which a hostile pattern could
  keep the server busy (minimatch 11.0.31).

## [0.2.1] - 2026-12-27

### Fixed

- The name of the person and *Sign out* stay on one line in the top bar, and the language menu is only as wide as it needs.

## [0.2.0] - 2026-12-27

### Added

- **People and levels.** People sign in with an email address and a password as a viewer, auditor, operator or administrator.
  Nobody has to sign in until the first administrator is made, with a setup code that the server writes to its log or that is
  given in `SETUP_CODE`, in the browser or through the API. Administrators add people, change levels, close accounts and give
  new passwords; a command on the server resets a password. See [docs/people-and-levels.md](docs/people-and-levels.md).
- An **audit log** of sign-ins, people, endpoints, credentials (never their values), datasets, runs and exports, for
  administrators and auditors. `AUDIT_RETENTION_DAYS` sets how long it is kept.
- **Single sign-on** with an OpenID Connect provider, such as Keycloak, beside the passwords or instead of them. The provider
  decides the levels, signing out ends the session at both, and the provider can end the sessions here. Off by default. See
  [docs/single-sign-on.md](docs/single-sign-on.md).
- **Tokens of programs** with a level (viewer, auditor or operator), an expiry of at most a year and a name in the audit log. They are
  shown once and can be revoked. They are recommended instead of `ADMIN_TOKEN`. See
  [docs/people-and-levels.md](docs/people-and-levels.md#tokens-of-programs).
- `Idempotency-Key` for `POST /runs`: a request that is sent again does not start a second run.
- **Theme choice:** light, dark or the same as the device.
- The language and the theme can be shared with other applications under the same parent domain, when a common start page has made
  the cookie `workbench_preferences`.
- `TRUST_PROXY` for one reverse proxy in front, so that the limit of sign-in attempts and the audit log use the person's
  own address.
- API: `/setup`, `/people`, `/me/password`, `/audit` and `/settings`; `createdBy` in datasets and runs; `signIn`, `person` and
  `permissions` in `/info`. The API description tells the level that each operation needs.

### Changed

- `ADMIN_TOKEN` works as before for programs. On the sign-in page it works until the first administrator has been made.
- One client address can send 1,200 requests a minute. The limit also counts requests that are refused.
- Sessions are stored in the database, so restarting the server no longer signs people out.
- An existing installation updates by itself and keeps its data. Without `ADMIN_TOKEN` it goes on working without signing in
  until the first administrator is made. What was made before the update has no maker, and only administrators can delete it.

### Security

- The log of the server has requests to `/auth/` without what is after the question mark.
- Only administrators see the query string and the user part in the addresses of endpoints and language models, because they may
  hold a key. The same goes for the values of the extra headers of an endpoint: others see `•••` in place of them. Reports never
  have any of these.
- A bearer token that is not valid is refused with 401 also where nobody signs in. Earlier it was ignored there.
- Reading the `Authorization` header takes linear time, so a header full of spaces cannot slow the server down.

### Fixed

- On a phone, tables with buttons and long addresses in the settings no longer make the page wider than the screen.

## [0.1.0] - 2026-12-18

First release of RAG Quality Studio: self-hosted evaluation of retrieval quality and citation behaviour in existing
RAG systems.

### Added

- **Datasets** of questions with expected source ids, optional graded relevance (1–3), reference answers, tags and
  notes, including questions the system should decline; edited in the browser and imported and exported as JSON
  (`rag-quality-studio-dataset` version 1) and CSV with English or Finnish column names.
- **REST adapter** with URL and body templates, a JSONPath-subset response mapping for retrieved ids, ranks, scores,
  the answer, cited ids and a declined flag, extra headers and an encrypted, write-only credential; a test call that
  shows what is read from a response.
- **Fixture adapter** (`rag-quality-studio-fixture` version 1) with simulated timeouts, HTTP errors and malformed
  responses.
- The **native integration contract** `rag-evaluation/1`, a generic request and response shape that works with the
  default settings.
- **Retrieval metrics:** recall@k, precision@k, hit rate@k, MRR and graded nDCG@k.
- **Citation checks:** malformed, not retrieved and not expected citations, answers without citations, expected
  sources not cited, and the shares of cited sources that are expected and retrieved.
- **Abstention checks** by flag, empty citations or phrases, with precision, recall and accuracy.
- **Runs** with a snapshot of the endpoint settings, a worker pool, progress, cancellation and history.
- **Baseline versus candidate comparisons** with per-question regressions and their reasons, highlighted in words and
  colour, and aggregate deltas.
- **Reports** in JSON, CSV and a self-contained, printable HTML page, in English and Finnish, with retrieval,
  citations, abstention and the optional subjective section kept apart.
- **Optional answer evaluation** with any OpenAI-compatible chat completions endpoint, off by default, only with the
  server setting, the dataset's explicit authorisation and a run that asks for it; labelled subjective and
  model-based.
- **REST API** under `/api/v1` with an OpenAPI 3.1 document, stable error codes, cursor paging and optimistic
  concurrency with `ETag` and `If-Match`.
- **Installation export and import** (`rag-quality-studio-export` version 1) without credentials, all or nothing.
- **Demo** with an invented company, a baseline and a candidate system and finished runs, in English or Finnish, and
  the same data as sample files.
- **Security:** localhost by default, optional administrator token with sessions, CSRF header, host check against
  DNS rebinding, SSRF guard at connect time with a private-network switch and an allow list, no redirects, time and
  size limits, AES-256-GCM credential encryption, redaction of secrets, strict Content-Security-Policy.
- Web interface in **English and Finnish**, light and dark, checked with axe-core for WCAG 2.2 AA.
- Docker image for `linux/amd64` and `linux/arm64` running as an unprivileged user with a read-only root filesystem,
  `compose.yaml`, and release archives with checksums.

[Unreleased]: https://github.com/JSP-IT/rag-quality-studio/compare/v0.3.0...HEAD
[0.3.0]: https://github.com/JSP-IT/rag-quality-studio/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/JSP-IT/rag-quality-studio/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/JSP-IT/rag-quality-studio/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/JSP-IT/rag-quality-studio/releases/tag/v0.1.0

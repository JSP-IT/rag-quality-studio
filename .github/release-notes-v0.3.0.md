RAG Quality Studio can now tell whether a run is good enough: you set the limits, a person approves the run that later ones are compared with, and every run gets a verdict with its reasons.

## What is new

- **Acceptance criteria** for a dataset and an endpoint: the lowest recall, hit rate, MRR and citation figures, the most failed requests, and the largest fall from the baseline.
- **Approved baselines.** A person approves a good run, and new ones are compared with it, not with the latest. So a slow decline is seen too.
- **Critical questions** that may not fail or get worse.
- **A verdict for every run:** passed, failed or not judged, with the reasons in plain words, also in the reports. A person can accept a failed run with a comment, and the verdict stays as it is.
- **Figures for a common start page**, such as that of [AI Security Workbench](https://github.com/JSP-IT/ai-security-workbench), when `SUMMARY_ORIGIN` is set.

All changes are in the [changelog](https://github.com/JSP-IT/rag-quality-studio/blob/v0.3.0/CHANGELOG.md).

## Updating

The update changes the database: copy the data volume first, because going back means restoring the copy. Datasets, runs and people stay. Nothing is judged before you set criteria.

## Good to know

- The figures compare the behaviour of a system with the expectations in your dataset. They do not prove that any answer is factually accurate, complete or safe, and neither does a passed verdict.
- Before others than you can reach the application, make the first administrator, or set `SETUP_CODE`.
- Everybody who can read endpoints sees the template of their request body, so do not write a secret into it. The credential has a field of its own.
- Single sign-on has been tried with Keycloak 26. Other providers have not been tried.

## Getting started

- Docker: create an `.env` with `SECRET_KEY=$(openssl rand -base64 32)`, run `docker compose up -d --build` and open http://localhost:8080, or run `ghcr.io/jsp-it/rag-quality-studio:0.3.0`.
- From the archive: download `rag-quality-studio-v0.3.0.tar.gz`, verify it with `SHA256SUMS`, run `npm ci --omit=dev --workspace=server` and `npm start`.
- Choose **Load demo** on the overview to see a finished comparison.

## Assets

- `rag-quality-studio-v0.3.0.tar.gz` and `rag-quality-studio-v0.3.0.zip`: the built web interface and server with the license, documentation, OpenAPI document and sample files.
- `SHA256SUMS`: checksums of the archives.
- Container image `ghcr.io/jsp-it/rag-quality-studio:0.3.0` (also `:0.3`) for `linux/amd64` and `linux/arm64`.

RAG Quality Studio now has people with levels, tokens for programs and an audit log. On your own computer it works as before, without signing in, until you make the first administrator.

## What is new

- **People and levels:** viewer, auditor, operator and administrator, with passwords of their own.
- **Tokens for programs** with a level, a last day and a name in the audit log. They can be revoked, and they are recommended instead of `ADMIN_TOKEN`. With them AI Workflow Toolkit can measure the quality of a search every week.
- **`Idempotency-Key`** for starting a run: a request that is sent again does not start a second one.
- **Single sign-on** with Keycloak or another OpenID Connect provider, off by default.
- **An audit log** of sign-ins, people, endpoints, datasets, runs and exports, without the values of credentials.
- **Theme choice:** light, dark or the same as the device. The language and the theme can also follow a common start page, such as that of [AI Security Workbench](https://github.com/JSP-IT/ai-security-workbench).
- **Limits:** one address can send 1,200 requests a minute, and a wrong token is always refused.

All changes are in the [changelog](https://github.com/JSP-IT/rag-quality-studio/blob/v0.2.0/CHANGELOG.md).

## Updating from 0.1.0

Copy the data volume first: the update changes the database, and going back means restoring the copy. Datasets, endpoints and runs stay. `ADMIN_TOKEN` works as before for programs. See [People and levels](https://github.com/JSP-IT/rag-quality-studio/blob/v0.2.0/docs/people-and-levels.md).

## Good to know

- The figures compare the behaviour of a system with the expectations in your dataset. They do not prove that any answer is factually accurate, complete or safe.
- Before others than you can reach the application, make the first administrator, or set `SETUP_CODE`.
- Everybody who can read endpoints sees the template of their request body, so do not write a secret into it. The credential has a field of its own.
- Single sign-on has been tried with Keycloak 26. Other providers have not been tried.

## Getting started

- Docker: create an `.env` with `SECRET_KEY=$(openssl rand -base64 32)`, run `docker compose up -d --build` and open http://localhost:8080, or run `ghcr.io/jsp-it/rag-quality-studio:0.2.0`.
- From the archive: download `rag-quality-studio-v0.2.0.tar.gz`, verify it with `SHA256SUMS`, run `npm ci --omit=dev --workspace=server` and `npm start`.
- Choose **Load demo** on the overview to see a finished comparison.

## Assets

- `rag-quality-studio-v0.2.0.tar.gz` and `rag-quality-studio-v0.2.0.zip`: the built web interface and server with the license, documentation, OpenAPI document and sample files.
- `SHA256SUMS`: checksums of the archives.
- Container image `ghcr.io/jsp-it/rag-quality-studio:0.2.0` (also `:0.2`) for `linux/amd64` and `linux/arm64`.

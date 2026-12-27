A small release of RAG Quality Studio: the name of the person and *Sign out* stay on one line in the top bar, and the language menu is only as wide as it needs.

What was new in 0.2 is told in the [notes of 0.2.0](https://github.com/JSP-IT/rag-quality-studio/releases/tag/v0.2.0), and all changes are in the [changelog](https://github.com/JSP-IT/rag-quality-studio/blob/v0.2.1/CHANGELOG.md).

## Updating

From 0.2.0 the database does not change. From 0.1.0 it does: copy the data volume first, because going back means restoring the copy. See [People and levels](https://github.com/JSP-IT/rag-quality-studio/blob/v0.2.1/docs/people-and-levels.md).

## Good to know

- The figures compare the behaviour of a system with the expectations in your dataset. They do not prove that any answer is factually accurate, complete or safe.
- Before others than you can reach the application, make the first administrator, or set `SETUP_CODE`.
- Everybody who can read endpoints sees the template of their request body, so do not write a secret into it. The credential has a field of its own.
- Single sign-on has been tried with Keycloak 26. Other providers have not been tried.

## Getting started

- Docker: create an `.env` with `SECRET_KEY=$(openssl rand -base64 32)`, run `docker compose up -d --build` and open http://localhost:8080, or run `ghcr.io/jsp-it/rag-quality-studio:0.2.1`.
- From the archive: download `rag-quality-studio-v0.2.1.tar.gz`, verify it with `SHA256SUMS`, run `npm ci --omit=dev --workspace=server` and `npm start`.
- Choose **Load demo** on the overview to see a finished comparison.

## Assets

- `rag-quality-studio-v0.2.1.tar.gz` and `rag-quality-studio-v0.2.1.zip`: the built web interface and server with the license, documentation, OpenAPI document and sample files.
- `SHA256SUMS`: checksums of the archives.
- Container image `ghcr.io/jsp-it/rag-quality-studio:0.2.1` (also `:0.2`) for `linux/amd64` and `linux/arm64`.

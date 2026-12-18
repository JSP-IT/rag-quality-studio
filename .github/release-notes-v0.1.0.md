First release of RAG Quality Studio: self-hosted evaluation of retrieval quality and citation behaviour in an existing RAG system. Record the questions people ask and the sources a good answer relies on, point the studio at your system's API, and see whether it retrieves and cites the right sources, declines what it should, and which questions regressed after a change.

## Highlights

- **Datasets** of questions with expected source ids, optional graded relevance and questions the system should decline, edited in the browser or imported from JSON and CSV.
- **REST adapter** for any JSON API, with a request template, a response mapping and an encrypted, write-only credential, plus a **fixture adapter** with recorded responses.
- **Retrieval metrics:** recall@k, precision@k, hit rate@k, MRR and graded nDCG@k, with the formulas documented.
- **Citation checks:** malformed, not retrieved and not expected citations, answers without citations and expected sources left uncited.
- **Abstention checks** by flag, empty citations or a phrase list, all deterministic.
- **Baseline versus candidate:** which questions regressed and why, highlighted in words and colour, and every aggregate metric with its direction.
- **Reports** in JSON, CSV and a self-contained, printable HTML page, with retrieval, citations, abstention and the optional subjective section kept apart.
- **Optional answer evaluation** with any OpenAI-compatible model, off by default and only for datasets that explicitly allow it, labelled subjective and model-based.
- **REST API** under `/api/v1` with an OpenAPI 3.1 document, for scripts and CI pipelines.
- **English and Finnish**, light and dark, with a demo of an invented company to get started.

The figures compare the system's behaviour with the expectations in your dataset. They do not prove that any answer is factually accurate, complete or safe.

## Security

- Localhost by default; an optional administrator token, CSRF protection and a host check against DNS rebinding for wider access.
- Outgoing requests are checked against private, loopback, link-local and cloud metadata addresses after name resolution, follow no redirects and have time and size limits.
- Credentials are encrypted with AES-256-GCM and never returned, logged, exported or put into reports.
- Strict Content-Security-Policy; every input is validated and escaped.

## Getting started

- Docker: create an `.env` with `SECRET_KEY=$(openssl rand -base64 32)`, run `docker compose up -d --build` and open http://localhost:8080, or run `ghcr.io/jsp-it/rag-quality-studio:0.1.0`.
- From the archive: download `rag-quality-studio-v0.1.0.tar.gz`, verify it with `SHA256SUMS`, run `npm ci --omit=dev --workspace=server` and `npm start`.
- Choose **Load demo** on the overview to see a finished comparison.

## Assets

- `rag-quality-studio-v0.1.0.tar.gz` and `rag-quality-studio-v0.1.0.zip`: the built web interface and server with the license, documentation, OpenAPI document and sample files.
- `SHA256SUMS`: checksums of the archives.
- Container image `ghcr.io/jsp-it/rag-quality-studio:0.1.0` (also `:0.1`) for `linux/amd64` and `linux/arm64`.

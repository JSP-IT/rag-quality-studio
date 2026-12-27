# Contributing

Thank you for helping to improve RAG Quality Studio. Bug reports, translations, documentation and code are all
welcome.

## Reporting issues

- Search the existing issues first.
- For bugs, describe what you did, what you expected and what happened, and include the version, the browser and
  how you run the studio (Docker, release archive or source). If a metric looks wrong, a small dataset and a fixture
  that show it help most (Settings → Export everything, or the dataset's JSON export and a fixture document); remove
  real questions, source ids and answers first.
- Report security problems privately as described in [SECURITY.md](SECURITY.md), not in public issues.

## Development setup

Requirements: Node.js 24 or later and npm.

```bash
npm ci
npm run dev:server   # the API on http://127.0.0.1:8080
npm run dev          # the web interface with hot reload
```

## Before you open a pull request

```bash
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium   # once
npm run test:e2e
npm run licenses
```

After a change to single sign-on also run `npm run test:keycloak`, which signs in through a real Keycloak in Docker. Build the image
first with `docker compose build`. CI does not run it.

CI runs the same steps, plus `npm audit`, a check that the build has no inline scripts or styles, the OpenAPI lint
with vacuum, a check that `VERSION`, the package versions, the changelog and the release notes agree, and a Docker
smoke test.

## Guidelines

- **Small, focused pull requests** with a clear description of the change and why it is needed.
- **Metrics** live in `server/src/eval` as pure functions: no database, network, adapters or server (ESLint enforces
  it). Every change to a formula needs a hand-computed test in `server/test/metrics.test.ts` or
  `server/test/compare.test.ts` and an update of [docs/metrics.md](docs/metrics.md).
- **Keep the sections apart:** retrieval, citations, abstention and the subjective model-based evaluation stay
  separate in the data, the API, the page and the reports. Model scores never decide whether something regressed.
- **No claims of accuracy:** the studio measures behaviour against a dataset; texts must not suggest that a score
  proves answers are correct.
- **API:** a change to the API needs `server/src/openapi.ts`, `npm run openapi` (the test compares
  `api/openapi.json`) and a note in the changelog. Keep `/api/v1` backwards compatible.
- **Levels:** every route is registered with `needs(...)`, the right it requires, and `server/test/people.test.ts` lists them
  all, so a new route is added there too. Something that changes data writes an entry to the audit log with `ctx.record`, with a
  text for the action in both languages, and without credentials or the text of questions.
- **Formats:** a change to a file format needs a new `formatVersion` when old readers would misread it, an update of
  [docs/export-formats.md](docs/export-formats.md) and, for the demo, `npm run samples`.
- **Security:** every outgoing request goes through the guarded transport (`server/src/adapters/transport.ts`);
  never log or return a credential; never insert raw HTML (ESLint refuses `dangerouslySetInnerHTML` and
  `innerHTML`); no inline scripts or styles; no requests to third parties.
- **Translations:** every text is in `src/i18n/en.ts` and `src/i18n/fi.ts`, report texts in
  `server/src/reports/labels.ts`, server messages in `server/src/http.ts`; the tests check that both languages have
  the same keys and placeholders.
- **Accessibility:** controls need visible labels, keyboard access and visible focus; status is never shown by colour
  alone. Colours come from the CSS variables in `src/styles.css` and must pass WCAG AA in light and dark (the browser
  tests check this with axe-core).
- **Example data:** only invented people, companies and `example.com` / `example.org` addresses.
- **Dependencies:** only add one when it is clearly needed. Its licence must be on the allow list in
  `scripts/check-licenses.mjs`.
- **Screenshots:** when the interface changes visibly, run `node scripts/screenshots.mjs` after `npm run build`. One
  run takes the English images and their Finnish twins in `docs/screenshots/fi/` (same names, same demo data).

## Commit messages

Use the imperative mood and explain why, for example "Count a source retrieved twice once, at its best rank".

## License

By contributing you agree that your contributions are licensed under the [MIT License](LICENSE).

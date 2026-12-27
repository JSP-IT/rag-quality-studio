# Dependency license review

RAG Quality Studio is released under the [MIT License](../LICENSE). Before release, the licenses of all dependencies
that are distributed with it (in the release archives and the container image) were reviewed.

## Web interface

| License | Packages | Compatible with MIT distribution |
|---|---|---|
| MIT | react, react-dom, scheduler | Yes |

The web interface has no other runtime dependencies: no component library, no icon set and no chart library.

## Server

| License | Packages | Compatible with MIT distribution |
|---|---|---|
| MIT | Fastify 5 and its parts (fastify, @fastify/static, @fastify/rate-limit, find-my-way, avvio, fast-json-stringify, ajv, pino, toad-cache and others), zod, openid-client with oauth4webapi, and jose (single sign-on) | Yes |
| BSD-3-Clause | fast-uri, light-my-request, secure-json-parse | Yes (permissive; keep the notices) |
| ISC | fastq, inherits, semver, setprototypeof, split2 | Yes (permissive, MIT-equivalent) |
| BlueOak-1.0.0 | glob, minimatch, path-scurry, lru-cache, minipass, @isaacs/nonrecursive-glob-match (used by @fastify/static) | Yes (permissive) |

The database is SQLite through Node.js's built-in `node:sqlite` module (SQLite is in the public domain), so the
server needs no native add-on and the container image builds for amd64 and arm64 without compilers. `node:sqlite` is
a newer part of Node.js; the studio uses only its basic features (prepared statements and transactions), and every
server test runs against it in CI.

`npm run licenses` counts **85 production packages**: 68 MIT, 6 BSD-3-Clause, 6 BlueOak-1.0.0 and 5 ISC.
There are no copyleft (GPL, LGPL, AGPL, MPL) or unknown licenses among the distributed dependencies.

## Development only

Not distributed: TypeScript, Vite, Vitest, ESLint, typescript-eslint, Testing Library, jsdom, Ajv and ajv-formats
(the OpenAPI tests), Playwright (Apache-2.0) and vacuum (the OpenAPI linter in CI, MIT). The browser tests use
**axe-core** (MPL-2.0) to check accessibility. MPL-2.0 is a file-level copyleft license; axe-core is only loaded into
the test browser during `npm run test:e2e`, is never bundled into the application, the release archives or the image,
and is not modified, so it places no obligations on the distributed application.

## Automated check

`npm run licenses` (run in CI) lists every production package and fails if a license is not on the allow list in
[scripts/check-licenses.mjs](../scripts/check-licenses.mjs): MIT, MIT-0, ISC, BSD-2-Clause, BSD-3-Clause, Zlib,
Apache-2.0, 0BSD, BlueOak-1.0.0, CC0-1.0, Unlicense. `npm run licenses -- --list` prints them all.

The container image is based on `node:24-alpine` (Node.js: MIT; Alpine Linux packages under their own licenses).

The favicon, the demo and all sample data were made for this project; every person, company and address in them is
invented.

Last reviewed on 2026-12-27.

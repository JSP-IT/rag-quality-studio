# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Report them privately through GitHub's
[private vulnerability reporting](https://github.com/JSP-IT/rag-quality-studio/security/advisories/new) for this
repository. Include the affected version, a description and, if possible, steps to reproduce.

We aim to acknowledge reports within 5 business days and will agree on a fix and disclosure timeline with you.

## Supported versions

| Version | Supported |
| --- | --- |
| 0.1.x | Yes |

## Scope

Of particular interest:

- server-side request forgery: any way to make the studio connect to a loopback, private, link-local or cloud
  metadata address that the settings do not allow, for example through redirects, DNS rebinding, IPv6 forms of IPv4
  addresses or URL tricks;
- disclosure of a stored credential through the API, logs, exports, reports or error messages;
- cross-site scripting through dataset texts, endpoint responses, imported files or the HTML reports;
- cross-site request forgery, DNS rebinding and ways around the administrator token or the session;
- formula injection through CSV exports;
- responses or files that make the server hang, run out of memory or crash;
- sending a dataset to a language model without the dataset's authorisation.

## How the studio handles your data

- **Everything stays on your server.** Datasets, endpoint settings, runs and results are stored in one SQLite file
  created with `0600` permissions. There is no telemetry, no analytics and no request to any service you did not
  configure.
- **Questions leave the server only** to the endpoint chosen for a run, and to a language model only when the server
  sets `JUDGE_ENABLED=true`, the dataset explicitly authorises it (the time is recorded) and the run names the model.
- **Credentials** for endpoints and language models are encrypted with AES-256-GCM using `SECRET_KEY`, bound to their
  record, never returned by the API (only whether one is stored), and kept out of logs, exports, reports and error
  messages.
- **Access:** the server listens on localhost by default. With `ADMIN_TOKEN` every request needs the token (bearer)
  or a session cookie (`HttpOnly`, `SameSite=Strict`, 12 hours, only its hash kept in memory); signing in is rate
  limited. Every change from a browser needs the `X-Requested-With: rag-quality-studio` header, and requests for
  unknown host names are refused (DNS rebinding).
- **Outgoing requests** are checked against the SSRF guard after name resolution, for every resolved address; private,
  loopback, link-local, metadata, multicast and reserved addresses are refused unless an administrator allows private
  networks or lists the host or network. Redirects are not followed, and every request has a time and size limit.
- **Untrusted input:** every API body, import and endpoint response is validated with limits on size, length and
  count. Request bodies are templated after parsing, so a question cannot change their structure. The web page
  renders text through React and never inserts raw HTML; HTML reports escape every value and carry a policy that
  allows no scripts; CSV exports protect cells that a spreadsheet would run as formulas.
- **Browser protection:** a strict Content-Security-Policy without inline scripts or styles, `X-Frame-Options:
  DENY`, `nosniff`, `Referrer-Policy: no-referrer` and `Cache-Control: no-store` on the API.

More detail: [docs/security.md](docs/security.md).

## Deployment recommendations

- Keep the default binding to localhost on a workstation. For a team, serve the studio through a reverse proxy with
  HTTPS, set `ADMIN_TOKEN`, `PUBLIC_URL` and `COOKIE_SECURE=true`.
- Keep `SECRET_KEY` and `ADMIN_TOKEN` in files or a secret store (`SECRET_KEY_FILE`, `ADMIN_TOKEN_FILE`), and back up
  the key together with the `/data` volume.
- Allow private networks or list hosts only for the systems you evaluate.
- Use credentials that can only call the evaluation endpoint of the system under test.
- Turn on model-based evaluation only where sending the dataset to that model is acceptable.

## Known limitations

- There are no user accounts: everyone with the administrator token has full access.
- Sessions are kept in memory; restarting the server signs everyone out.
- A language model's score can be influenced by the text it scores, despite the prompt; it is reported as a
  subjective opinion and never used for the deterministic checks.
- Exports, reports and CSV files are plain files and are not encrypted. Exports contain your datasets and the
  system's answers.

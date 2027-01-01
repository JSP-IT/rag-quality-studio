# Security

RAG Quality Studio is a self-hosted tool for one team. It stores datasets, endpoint settings, credentials and results
on its own server, and it sends requests to the RAG systems you configure. This page describes how it protects those
and what you have to do when you deploy it. For reporting a vulnerability see [SECURITY.md](../SECURITY.md).

## Where data is kept

- Everything is stored in one SQLite file (`DATABASE_PATH`, `/data/rag-quality-studio.db` in the container), created
  with `0600` permissions. Nothing is sent to any service you did not configure: no telemetry, no third-party
  requests from the browser or the server.
- The questions of a dataset are sent **only** to the endpoint chosen for a run, and to a language model only when
  the server allows model-based evaluation, the dataset explicitly authorises it and the run names the model (see
  [metrics.md](metrics.md#4-answer-evaluation-subjective-model-based)).
- Exports and reports are files you download; they never contain credentials.

## Access

- The server listens on **127.0.0.1** by default (`HOST`). The Docker image listens on all interfaces inside the
  container, and [compose.yaml](../compose.yaml) publishes the port on 127.0.0.1 only.
- **Signing in begins** when the first administrator is made, or from the first start with `SETUP_CODE` or `ADMIN_TOKEN`.
  Before that anyone who can reach the port has full access, and the server logs a warning when it listens beyond localhost.
  **Set `SETUP_CODE` as soon as anyone but you can reach the app.** What each level may do is in
  [people-and-levels.md](people-and-levels.md).
- Then every API request needs a session from signing in on the web page, or `Authorization: Bearer` with a token
  of a program or `ADMIN_TOKEN` (at least 16 characters, or `ADMIN_TOKEN_FILE`). Every endpoint names the right it needs, the server refuses to start with one
  that does not, and the level of the person is read from the database on every request.
- The session is a random token in an `HttpOnly`, `SameSite=Strict` cookie (`Secure` with `COOKIE_SECURE=true`). Only its hash
  is stored, and it expires after 12 hours. Signing out, closing the account and a new password end it.
- **Tokens of programs** have 256 random bits, a level below administrator and an expiry. Only their SHA-256 hash is stored. A bearer
  token that is not valid is always refused; it never falls back to a session or to an installation where nobody signs in.
- Passwords have at least 10 characters and are stored as scrypt hashes. Signing in is limited to 10 requests a minute from one
  address, and stops for 15 minutes after 10 wrong attempts for an address or an account. The answer and its time are the same
  whether the account exists or not. Tokens and codes are compared in constant time.
- Behind a proxy set `TRUST_PROXY=true`, so that these limits are per person and not for everyone together. Only the address that
  the proxy itself added is used.
- **Single sign-on** ([single-sign-on.md](single-sign-on.md)) uses the authorization code flow with PKCE, `state` and `nonce`. The
  signature, issuer, audience and expiry of the ID token are checked. An account is linked by email address, and takes a new
  address, only when the provider has verified it. The provider's logout token is checked in the same way, and it is the only
  request that needs no known host name and no anti-forgery header: its signature is the authorization. Tokens, codes and the
  client secret are not logged. The ID token is stored in the database with the session, so protect the file.
- Every request that changes something (and is not authorised by a bearer token) needs the header
  `X-Requested-With: rag-quality-studio`. Browsers cannot send it across sites without permission, so this blocks
  cross-site request forgery.
- **Host names** are checked against DNS rebinding: the server answers only requests for `ALLOWED_HOSTS`, else the
  host of `PUBLIC_URL`, else (when signing in is needed) any host, else only `localhost`, `127.0.0.1` and `[::1]`. Others get
  `403 forbidden_host`.

## Credentials

- Endpoint and language-model credentials are encrypted with **AES-256-GCM** using `SECRET_KEY` (32 bytes, base64 or
  hex, or `SECRET_KEY_FILE`). Each value has a random nonce and is bound to its record (`table:id` as additional
  authenticated data), so a value copied to another record does not decrypt.
- Without `SECRET_KEY` the studio works, but refuses to store credentials.
- The API never returns a credential, only whether one is stored (`hasSecret`). Credentials are write-only in the web
  page as well.
- Credentials are not in exports, reports, logs or error messages: request logs redact `Authorization` and `Cookie`
  headers, and error texts from endpoints are passed through a redaction step that removes the stored credential and
  anything that looks like a bearer token, an API key, a password or an `sk-…` key.
- A key belongs in the stored credential. If the address of an endpoint or a language model still has one after the question mark, only
  administrators see it: others, reports and programs get the address without it. Of the extra headers of an endpoint they get only
  the names, with `•••` in place of the values. The body template is shown to everyone who can read, so never put a key there.
- Losing `SECRET_KEY` makes the stored credentials unreadable (runs then fail with `secret_unavailable`); store them
  again with a new key. Changing the key has the same effect.

## Outgoing requests (SSRF)

The REST adapter and the language-model client make HTTP requests to addresses that an administrator types in. To
stop the studio from being used to reach internal services:

- Only `http://` and `https://` URLs, without user names or passwords in them.
- The address is checked **when the connection is made**, after name resolution, for every address the name resolves
  to. A host name that resolves to an internal address (also on a later request, as in DNS rebinding) is refused, and
  the connection only goes to the checked address. IPv4 addresses inside IPv6 (`::ffff:127.0.0.1`) are checked as
  IPv4.
- Refused by default:

  | Class | Ranges |
  |---|---|
  | Cloud metadata | 169.254.169.254, 100.100.100.200, fd00:ec2::254 |
  | Unspecified (never allowed) | 0.0.0.0/8, :: |
  | Loopback | 127.0.0.0/8, ::1 |
  | Link-local | 169.254.0.0/16, fe80::/10 |
  | Private | 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 100.64.0.0/10 (carrier-grade NAT), fc00::/7 |
  | Multicast (never allowed) | 224.0.0.0/4, ff00::/8 |
  | Reserved and documentation | 192.0.0.0/24, 192.0.2.0/24, 198.18.0.0/15, 198.51.100.0/24, 203.0.113.0/24, 240.0.0.0/4, ::/96, 64:ff9b::/96, 64:ff9b:1::/48, 100::/64, 2001:db8::/32, 2002::/16 |

- `ALLOW_PRIVATE_NETWORKS=true` allows **private and loopback** addresses (a RAG system on your own network). It never
  allows metadata, link-local, multicast or unspecified addresses.
- `ENDPOINT_ALLOW_LIST` (comma separated) allows specific hosts or networks: exact host names, `*.example.com` for
  every subdomain, and CIDR ranges such as `10.20.0.0/16`. A host name entry never unlocks a metadata address; a CIDR
  entry allows exactly the range it names.
- Redirects are never followed.
- Every request has a time limit (per endpoint, capped by `MAX_TIMEOUT_MS`, default 120 s) and a response size limit
  (per endpoint, capped by `MAX_RESPONSE_BYTES`, default 5 MiB), checked from `Content-Length` and again while
  reading. Cancelling a run stops its requests.
- Endpoint URLs with a literal IP address are checked when they are saved, so mistakes show up early.

## Untrusted input

Datasets, CSV and JSON imports, fixture documents and every endpoint response are untrusted.

- Every API body is validated (types, lengths, counts) before use; unknown fields are dropped. Imports are checked
  completely before anything is written.
- Responses are parsed as JSON with size and count limits; fields of the wrong type are ignored with a warning.
- Body templates are parsed before the question is inserted, so a question cannot change the structure of a request
  body; URL placeholders are URL-encoded.
- The web page renders everything through React, which escapes text; raw HTML is never inserted (a lint rule forbids
  it). The HTML reports escape every value.
- CSV exports protect cells that a spreadsheet would run as a formula.
- Request bodies are limited in size (1 MiB; 20 MiB for dataset, question and endpoint imports; 100 MiB for an
  installation import). One client address can send 1,200 requests a minute, whether they are allowed or not, so tokens cannot be
  tried without end. Signing in (also with single sign-on), the provider's logout tokens, loading the demo and testing an
  endpoint have lower limits of their own.

## Browser protection

The server sends a strict Content-Security-Policy without inline scripts or styles (`default-src 'self'; script-src
'self'; style-src 'self'; … frame-ancestors 'none'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`,
`Referrer-Policy: no-referrer`, a `Permissions-Policy` that turns off camera, microphone, location and payments,
`Cross-Origin-Opener-Policy` and `Cross-Origin-Resource-Policy: same-origin`, and `Cache-Control: no-store` on the
API.
Downloaded HTML reports have their own policy that allows no scripts and no external content at all.

### The summary for another origin

With `SUMMARY_ORIGIN` the pages of one other origin, such as the start page of AI Security Workbench, may read
`GET /api/v1/summary` in the browser with the session of the person. Without the setting no other origin can read anything.

- Only that path, only `GET`, and only when the `Origin` of the request is exactly the setting: the answer then has
  `Access-Control-Allow-Origin` with that origin, never `*`, and `Access-Control-Allow-Credentials: true`. It has them also with
  `401`, so that the page can tell the person to sign in. No other path, method or header is allowed. An invalid setting stops the
  server at the start.
- The answer has numbers, addresses in the studio and, for administrators, the names and last days of the tokens of programs. It has
  no titles, questions, names of people or secrets. What a person gets is what they see in the studio itself.
- The session cookie stays `SameSite=Strict`, so the browser sends it only when both applications are under the same registrable domain,
  such as `workbench.example.com` and `rag.example.com`.
- A session ends 12 hours after signing in, whether the summary is asked or not.
- While nobody signs in, everyone who can reach the studio can read everything, and the pages of that origin can read the summary.

Set only an origin that you run yourself: a page there gets the figures of everyone who opens it while signed in here.

## Deployment checklist

1. Keep the default binding to localhost, or put the studio behind a **reverse proxy with HTTPS**.
2. Set `SECRET_KEY` (from a file or a secret store; back it up) if you store credentials.
3. Set `SETUP_CODE` and make the first administrator as soon as anyone but you can reach the studio. Behind HTTPS set
   `COOKIE_SECURE=true`, and behind one proxy `TRUST_PROXY=true`.
4. Set `PUBLIC_URL` (or `ALLOWED_HOSTS`) to the address people use.
5. Allow private networks or list hosts only for the systems you evaluate.
6. Back up the data volume; the export does not contain credentials, people or the audit log.

Example reverse proxy (Caddy):

```caddyfile
rag-quality.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

with `PUBLIC_URL=https://rag-quality.example.com`, `COOKIE_SECURE=true`, `TRUST_PROXY=true` and `SETUP_CODE` set. nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    client_max_body_size 110m;
}
```

## Language models

Model-based answer evaluation is off unless the server sets `JUDGE_ENABLED=true`, a dataset authorises it and a run
names the model. Then the questions, reference answers and the system's answers of that dataset are sent to the
configured endpoint. The prompt marks them as data and tells the model to ignore instructions inside them, but no
prompt can guarantee that; the reply is parsed strictly and only a score from 1 to 5 and a short rationale are kept,
labelled as subjective.

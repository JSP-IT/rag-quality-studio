# People and levels

Who can sign in, what each may do, the audit log, and how the language and the theme can be shared with other
applications.

## When signing in begins

The studio starts without signing in, for one person on their own computer. Signing in begins when one of these
happens, and then holds for everybody:

| What is set | What happens |
|---|---|
| Nothing | **Nobody signs in.** Everyone who can reach the address may do everything, as in version 0.1. The server answers only to `localhost`, `127.0.0.1` and `[::1]` (and to `PUBLIC_URL` or `ALLOWED_HOSTS`, if you set them). Signing in begins the moment the **first administrator** is made under *People* |
| `SETUP_CODE` | Signing in is needed from the first start. Until the first administrator has been made, the page shows only the form for it |
| `ADMIN_TOKEN` | Signing in is needed from the first start. People sign in with the token until the first administrator has been made. After that the token works only for programs |
| `OIDC_ISSUER` | Signing in is needed from the first start, with [single sign-on](single-sign-on.md). The provider decides each person's level |

## The first administrator

**In the browser.** Open *People* (or the first page, when signing in is already needed) and fill in the setup code,
your name, email address and a password of at least 10 characters. The code is

- the value of `SETUP_CODE` (or `SETUP_CODE_FILE`), at least 8 characters, if you gave one. It is never written to the log;
- otherwise one that the server makes at each start and writes to its log: `docker compose logs app`;
- not needed at all when you are signed in with `ADMIN_TOKEN`. The server then makes no code.

**Without a browser,** for an automatic installation, give `SETUP_CODE` beforehand and send:

```bash
curl -fsS -X POST https://rag-quality.example.com/api/v1/setup \
  -H 'Content-Type: application/json' -H 'X-Requested-With: rag-quality-studio' \
  -d "{\"code\": \"$SETUP_CODE\", \"name\": \"Aino Example\", \"email\": \"aino@example.com\", \"password\": \"$PASSWORD\"}"
```

It works once: afterwards the answer is `409 already_set_up`, and the setup code does nothing.

Administrators add the others under *People*. There is no registration, and the studio sends no email: give the
password to the person yourself and ask them to change it under *My account*.

## Levels

| | Viewer | Auditor | Operator | Administrator |
|---|---|---|---|---|
| Read datasets, endpoints (without credentials), runs, comparisons and reports, and download them | Yes | Yes | Yes | Yes |
| Make, import and change datasets and questions | | | Yes | Yes |
| Authorise a dataset for a language model | | | Yes | Yes |
| Start and cancel runs | | | Yes | Yes |
| Delete datasets and runs | | | Their own | All |
| Make, change, test and delete endpoints and language models, and store credentials | | | | Yes |
| Load and remove the demo; export and import the installation | | | | Yes |
| See the audit log, the people and the server settings (never secrets) | | Yes | | Yes |
| Add people, change levels, close accounts, give new passwords | | | | Yes |
| Change their own password | Yes | Yes | Yes | Yes |

The names in Finnish are *Lukija*, *Auditoija*, *Käyttäjä* and *Ylläpitäjä*.

- An **auditor** changes nothing in the studio. The level is not a step between the others: it is reading, and the log.
- An endpoint sends questions to another server, so only an administrator makes and changes endpoints.
- **Their own** work is what the person has made while signed in. What was made in version 0.1, without signing in, with
  `ADMIN_TOKEN` or by importing the installation has no maker, and only an administrator can delete it. Deleting a dataset
  deletes its runs, so an operator cannot delete a dataset that has runs of others.
- A new level, a closed account and a new password from an administrator take effect at once, also in sessions that are open.
- An account is **closed**, not deleted, so that the audit log goes on telling who did what. It can be opened again.
- The last administrator who can sign in cannot be closed or given another level.

The server checks the level of every request; the page only hides what would be refused.

## A forgotten password

An administrator gives a new one under *People*. If no administrator can sign in, run the command on the server. It
prints a new password and ends the sessions of the person:

```bash
docker compose exec app node dist/reset-password.js aino@example.com      # compose.yaml
docker exec <container> node dist/reset-password.js aino@example.com      # docker run
npm run reset-password --workspace server -- aino@example.com             # source or release archive
```

The command uses `DATABASE_PATH` like the server does. It is written to the audit log.

## ADMIN_TOKEN

`ADMIN_TOKEN` is for scripts and CI: `Authorization: Bearer <token>` has all the rights of an administrator, before and
after people have been added. It is one token for the whole installation; there are no tokens for single persons or programs.
Its actions are in the audit log as *Administrator token*. If no program needs it, remove it once the first administrator
has been made.

## Audit log

Administrators and auditors see under *Audit log* who did what, to what and when, with the network address:

- signing in and out, failed attempts and wrong setup codes, and whether it was with single sign-on;
- people: adding, changes, levels, closing, passwords;
- endpoints and language models: changes (the names of the changed settings, not their values), storing and removing a
  credential, test questions;
- datasets, questions, runs, the demo;
- downloads of reports and datasets, and exporting and importing the installation.

It never has passwords, tokens, credentials or the text of questions and answers. An email address that nobody has is not
kept from a failed sign-in, because people sometimes type their password in the wrong field.

Entries cannot be changed: the application has no function for it, and the database refuses it. Entries older than
`AUDIT_RETENTION_DAYS` (365 by default) are removed. Someone who can write to the database file itself can change
everything in it, so protect the file and its backups. Programs read the log at `GET /api/v1/audit`.

People, passwords and the audit log are not in *Export everything*. To back them up, copy the data volume.

## Behind a reverse proxy

Set `TRUST_PROXY=true` when there is **exactly one** proxy in front of the studio and people cannot get past it. The limit
of sign-in attempts and the audit log then use the address that the proxy saw, from the last value of
`X-Forwarded-For`. Without the setting that header is ignored, everyone behind the proxy has the address of the proxy, and
the wrong passwords of one person can stop the others from signing in for 15 minutes. Without a proxy leave the setting off:
otherwise anyone can choose the address that is written down.

## Updating from 0.1

Update as usual; the database gets the new tables at the first start, and no data is lost. Take a copy of the data volume
first, as before any update.

- **Without `ADMIN_TOKEN`** everything goes on working without signing in, until you make the first administrator.
- **With `ADMIN_TOKEN`** people sign in with it as before, and programs notice no difference. When you make the first
  administrator, the token stops working on the sign-in page, and goes on working for programs.
- **Going back to 0.1** opens the studio again: version 0.1 starts with the same database and keeps the data, but it knows
  nothing of people and levels. Without `ADMIN_TOKEN` everyone who can reach the address may do everything, so set it first.

## Together with other applications

The studio works alone. If it runs beside others under the same parent domain, such as `rag.example.com` and
`audit.example.com`, they can share the language and the theme: what a person chooses in one holds in all of them.

A common start page makes a cookie for it, `workbench_preferences`, with a value such as
`language=fi&theme=dark&domain=example.com`. The studio never makes the cookie. When it is there, its values win over the
choices made here earlier, and the studio's own switches write the new choice to it. A page that is already open takes a
change into use when the person comes back to it, without losing what is being written. A cookie whose `domain` is not the
address of the studio or a parent of it is ignored, and so are unknown values. The cookie has nothing secret, it has no
effect on who may do what, and there is nothing to set.

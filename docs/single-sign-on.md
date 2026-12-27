# Single sign-on

People can sign in with the accounts of an OpenID Connect provider, such as Keycloak. It is off by default: without
`OIDC_ISSUER` the studio has its own [people and passwords](people-and-levels.md). Programs do not
sign in with the provider: they use [tokens of their own](people-and-levels.md#tokens-of-programs) in both cases, or `ADMIN_TOKEN`
if they must have the rights of an administrator.

Tested with Keycloak 26. Another provider works if it puts the levels into the same claim of the ID token.

## Settings of the studio

```bash
PUBLIC_URL=https://rag-quality.example.com
OIDC_ISSUER=https://auth.example.com/realms/example
OIDC_CLIENT_ID=rag-quality-studio
OIDC_CLIENT_SECRET=…            # or OIDC_CLIENT_SECRET_FILE
OIDC_PROVIDER_NAME=Example      # optional: the name on the button
AUTH_LOCAL_LOGIN=false          # optional, once single sign-on works
```

With only a part of them the server does not start, and tells what is missing. The browser and the server must both reach
the provider at the address of `OIDC_ISSUER`. It must use `https`, except on this computer (`localhost` and `*.localhost`) or
with `OIDC_ALLOW_HTTP=true` in a network that you trust. It may be in a private network: `ALLOW_PRIVATE_NETWORKS` is about the
endpoints that are measured, not about this. The server starts also when the provider does not answer yet.

## Settings of Keycloak

1. **Clients → Create client:** type *OpenID Connect*, client ID `rag-quality-studio`. Turn *Client authentication* on and
   leave only *Standard flow*.
2. Addresses, with your own `PUBLIC_URL`:
   - *Valid redirect URIs:* `https://rag-quality.example.com/auth/oidc/callback`
   - *Valid post logout redirect URIs:* `https://rag-quality.example.com/`
3. **Credentials:** copy the client secret to `OIDC_CLIENT_SECRET`.
4. **Advanced:** *Proof Key for Code Exchange Code Challenge Method* `S256`.
5. **Settings → Logout settings:** *Front channel logout* off, *Backchannel logout URL*
   `https://rag-quality.example.com/auth/oidc/backchannel-logout`, *Backchannel logout session required* on. An address inside
   your network works too, such as `http://app:8080/auth/oidc/backchannel-logout`.
6. **Roles:** make `viewer`, `auditor`, `operator` and `admin` ([who may do what](people-and-levels.md#levels)).
7. **Client scopes → rag-quality-studio-dedicated → Add mapper → By configuration → User Client Role:** client ID
   `rag-quality-studio`, token claim name `resource_access.rag-quality-studio.roles`, *Multivalued* on, *Add to ID token* on.
   Without this the studio says that you do not have access, because Keycloak puts the roles only into the access token by
   default.
8. Give the roles to people, or to groups whose members get them.

## How it works

- **Sign-in:** authorization code with PKCE, `state` and `nonce`. `/auth/oidc/login?next=%2F%23%2Fruns` is a link that leads
  through the sign-in to a page of the studio. With `lang=fi` or `lang=en` the page opens in that language.
- **Level:** `resource_access.<client id>.roles` of the ID token. Large and small letters are the same. Of several levels the
  last one in the order viewer, auditor, operator, admin counts, and unknown names are ignored. Someone without a level is not
  let in.
- **The first administrator:** in a new installation it is enough that someone with the role `admin` signs in. The setup code is
  not needed. As soon as single sign-on is on, everybody signs in.
- **Accounts:** the first sign-in makes an account. If the email address belongs to an account here already, that account is
  used, but only when the provider says that the address has been verified. The name and the level are updated at every
  sign-in, so a new level from the provider takes effect at the next one. An account that you close in the studio stays closed.
- **Email address:** a new address is taken into use only when the provider has verified it; until then the account keeps the
  earlier one. When someone with a new identity at the provider gets an account that was already linked, for example a person
  who was made there again, the account's earlier sessions end and its password is removed.
- **Session:** 12 hours, as with a password. Closing an account at the provider does not end a session that is open here: end
  the person's sessions there too, or close the account in the studio.
- **Both ways in use:** an account that had a password before single sign-on keeps it. Closing the person's account at the
  provider does not close this way in, so close the account in the studio too, or set `AUTH_LOCAL_LOGIN=false`.
- **Signing out** ends the session here and at the provider. When a session ends at the provider, or an administrator ends it
  there, the provider tells the studio, and a page that is open goes back to the sign-in at its next request.
- **Only single sign-on** (`AUTH_LOCAL_LOGIN=false`): the first page leads straight to the provider, and there are no passwords,
  no setup code and no adding of people in the studio. Check first that someone gets the role `admin` from the provider.
- **If the provider is lost,** set `AUTH_LOCAL_LOGIN=true` and give an administrator a password with the
  [command on the server](people-and-levels.md#a-forgotten-password).
- **Turning it off:** remove the settings. The sessions that came from single sign-on end when the server starts, and the accounts
  stay. An administrator without a password gets one with the same command.

The audit log tells who signed in this way, whose account was made or changed by it, and why someone was not let in.

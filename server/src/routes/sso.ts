// Single sign-on: going to the provider, returning from it, and signing out from there. These addresses are outside
// /api, because a browser and the provider use them, not the page. See docs/single-sign-on.md.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { attachSession, type AppContext } from '../context.ts';
import type { Language } from '../domain/types.ts';
import { languageOf } from '../http.ts';
import { sameSecret } from '../security/crypto.ts';
import { LogoutTokenError, OidcUnavailableError, PENDING_SECONDS, safeNext, type OidcClient } from '../security/oidc.ts';
import { parseCookies } from '../security/sessions.ts';
import type { LinkRefusal } from '../services/people.ts';

const PENDING_COOKIE = 'rqs_oidc';
/** The browser was sent to the provider less than a minute ago, so it is not sent again: this stops a loop. */
export const AUTO_COOKIE = 'rqs_sso_auto';
export const SIGNED_OUT_COOKIE = 'rqs_signed_out';
/** The language that the sign-in address asked for, until the page has read it. */
export const LANGUAGE_COOKIE = 'rqs_language';

/** Limits of one client address a minute. Many people can share one, and the provider signs everyone out from one. */
export const SIGN_INS_PER_MINUTE = 60;
export const SIGN_OUTS_PER_MINUTE = 300;
const limit = (max: number) => ({ rateLimit: { max, timeWindow: 60_000 } });

/** Sets a short-lived cookie beside the session. SameSite=Lax: the person returns from another site. No value removes it. */
export function setFlag(reply: FastifyReply, ctx: AppContext, name: string, value: string, seconds: number, path = '/'): void {
  const parts = [`${name}=${value}`, `Path=${path}`, 'HttpOnly', 'SameSite=Lax', `Max-Age=${value ? seconds : 0}`, ...(ctx.config.cookieSecure ? ['Secure'] : [])];
  // Fastify gathers several Set-Cookie headers.
  reply.header('Set-Cookie', parts.join('; '));
}

export const languageFrom = (value: unknown): Language | null => (value === 'fi' || value === 'en' ? value : null);

type Refusal = LinkRefusal | 'failed' | 'unavailable' | 'too_many';
const TEXTS: Record<Language, Record<Refusal | 'title' | 'back' | 'app', string>> = {
  en: {
    app: 'RAG Quality Studio',
    title: 'Signing in did not succeed',
    back: 'Back to RAG Quality Studio',
    failed: 'Single sign-on did not succeed. Try again.',
    too_many: 'There are too many requests from your address. Try again in a minute.',
    unavailable: 'The sign-in service does not answer right now. Try again in a moment.',
    no_access: 'You do not have access to this application. Ask your administrator.',
    no_email: 'Your account has no email address. Ask your administrator to add one.',
    email_conflict: 'Someone here already has your email address, and it could not be connected to your account. Ask your administrator.',
    closed: 'Your account in this application is closed. Ask your administrator.',
  },
  fi: {
    app: 'RAG-laadunvarmistus',
    title: 'Kirjautuminen ei onnistunut',
    back: 'Takaisin RAG-laadunvarmistukseen',
    failed: 'Kertakirjautuminen ei onnistunut. Yritä uudelleen.',
    too_many: 'Osoitteestasi tulee liian monta pyyntöä. Yritä minuutin kuluttua uudelleen.',
    unavailable: 'Kirjautumispalvelu ei juuri nyt vastaa. Yritä hetken kuluttua uudelleen.',
    no_access: 'Sinulla ei ole pääsyä tähän sovellukseen. Kysy ylläpitäjältä.',
    no_email: 'Tililläsi ei ole sähköpostiosoitetta. Pyydä ylläpitäjää lisäämään se.',
    email_conflict: 'Sähköpostiosoitteesi on täällä jo käytössä, eikä sitä voitu yhdistää tiliisi. Kysy ylläpitäjältä.',
    closed: 'Tilisi tässä sovelluksessa on suljettu. Kysy ylläpitäjältä.',
  },
};

const CSS = `:root{color-scheme:light dark}
body{margin:0;font:16px/1.5 system-ui,sans-serif;background:Canvas;color:CanvasText}
main{max-width:34rem;margin:15vh auto 0;padding:0 1.5rem}
h1{font-size:1.5rem;margin:0 0 1rem}
a{color:LinkText}
`;

export async function registerSsoRoutes(app: FastifyInstance, ctx: AppContext, oidc: OidcClient): Promise<void> {
  const { config, people, sessions, audit } = ctx;
  /** The path of the public address, when a proxy serves the application under one. */
  const base = new URL(oidc.settings.postLogoutRedirectUri).pathname.replace(/\/$/, '');
  const setPending = (reply: FastifyReply, value: string) => setFlag(reply, ctx, PENDING_COOKIE, value, PENDING_SECONDS, `${base}/auth/oidc`);

  const refuse = (req: FastifyRequest, reply: FastifyReply, status: number, reason: Refusal, chosen: Language | null) => {
    const language = chosen ?? languageOf(req);
    const t = TEXTS[language];
    return reply
      .status(status)
      .header('Cache-Control', 'no-store')
      .type('text/html; charset=utf-8')
      .send(
        `<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t.title} – ${t.app}</title>
<link rel="stylesheet" href="${base}/auth/oidc/page.css">
</head>
<body>
<main>
<h1>${t.title}</h1>
<p>${t[reason]}</p>
<p><a href="${base}/">${t.back}</a></p>
</main>
</body>
</html>
`,
      );
  };

  app.setErrorHandler((err: { statusCode?: number }, req, reply) => {
    if (err.statusCode === 429) return refuse(req, reply, 429, 'too_many', null);
    req.log.error(err);
    return refuse(req, reply, 500, 'failed', null);
  });

  app.get('/auth/oidc/page.css', async (_req, reply) => reply.type('text/css; charset=utf-8').send(CSS));

  app.get('/auth/oidc/login', { config: limit(SIGN_INS_PER_MINUTE) }, async (req, reply) => {
    const query = req.query as { next?: unknown; lang?: unknown };
    const language = languageFrom(query.lang);
    try {
      const { url, pending } = await oidc.start(safeNext(query.next), language);
      setPending(reply, pending);
      return reply.header('Cache-Control', 'no-store').redirect(url, 303);
    } catch (err) {
      req.log.warn({ err }, 'the sign-in service does not answer');
      return refuse(req, reply, 503, 'unavailable', language);
    }
  });

  app.get('/auth/oidc/callback', { config: limit(SIGN_INS_PER_MINUTE) }, async (req, reply) => {
    const query = req.url.split('?').slice(1).join('?');
    const params = new URLSearchParams(query);
    const pending = oidc.open(parseCookies(req.headers.cookie)[PENDING_COOKIE]);
    setPending(reply, '');
    // The state must be the one that this browser started with.
    if (!pending || !sameSecret(params.get('state') ?? '', pending.state)) return refuse(req, reply, 400, 'failed', pending?.language ?? null);
    if (params.has('error')) {
      req.log.info({ error: params.get('error') }, 'the sign-in service refused');
      return refuse(req, reply, 400, 'failed', pending.language);
    }
    let result: Awaited<ReturnType<OidcClient['finish']>>;
    try {
      result = await oidc.finish(query, pending);
    } catch (err) {
      const unavailable = err instanceof OidcUnavailableError;
      // Only the kind of the error: its details can have parts of a token.
      req.log.warn({ reason: err instanceof Error ? `${err.name}: ${err.message}` : 'unknown' }, 'single sign-on failed');
      return refuse(req, reply, unavailable ? 503 : 400, unavailable ? 'unavailable' : 'failed', pending.language);
    }
    const link = people.link(result.identity, (change) =>
      audit.write({ kind: 'person', id: change.person.id, name: change.person.name, address: req.ip }, change.action, { id: change.person.id, name: change.person.name, details: change.details }),
    );
    if ('refused' in link) {
      audit.write({ kind: 'open', id: null, name: '', address: req.ip }, 'sign_in.failed', {
        name: result.identity.name || result.identity.email,
        details: { reason: link.refused },
      });
      return refuse(req, reply, 403, link.refused, pending.language);
    }
    const { person } = link;
    audit.write({ kind: 'person', id: person.id, name: person.name, address: req.ip }, 'sign_in', { details: { method: 'sso' } });
    attachSession(reply, config, sessions.create(person.id, result));
    setFlag(reply, ctx, SIGNED_OUT_COOKIE, '', 0);
    if (pending.language) setFlag(reply, ctx, LANGUAGE_COOKIE, pending.language, PENDING_SECONDS);
    return reply.header('Cache-Control', 'no-store').redirect(`${base}${pending.next}`, 303);
  });
}

/**
 * The provider tells here that a person has signed out elsewhere (OpenID Connect Back-Channel Logout 1.0). The signature of
 * the token is the authorization, so there are no cookies and no CSRF header.
 */
export async function registerBackchannelLogout(app: FastifyInstance, ctx: AppContext, oidc: OidcClient | null): Promise<void> {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 64 * 1024 }, (_req, text, done) => done(null, new URLSearchParams(String(text))));
  app.setErrorHandler((err: { statusCode?: number }, req, reply) => {
    if (err.statusCode === 429) return reply.status(429).send({ error: 'rate_limited' });
    const ours = !err.statusCode || err.statusCode >= 500;
    if (ours) req.log.error(err);
    return reply.status(ours ? 500 : 400).send({ error: ours ? 'internal' : 'invalid_request' });
  });

  const noStore = async (_req: FastifyRequest, reply: FastifyReply) => void reply.header('Cache-Control', 'no-store');
  app.post('/auth/oidc/backchannel-logout', { config: limit(SIGN_OUTS_PER_MINUTE), onRequest: noStore }, async (req, reply) => {
    if (!oidc) return reply.status(404).send({ error: 'not_found' });
    const token = req.body instanceof URLSearchParams ? req.body.get('logout_token') : null;
    if (!token) return reply.status(400).send({ error: 'invalid_request' });
    try {
      const ended = ctx.sessions.endFromProvider(await oidc.verifyLogoutToken(token));
      for (const p of ended) ctx.audit.write({ kind: 'person', id: p.id, name: p.name, address: '' }, 'sign_out', { details: { method: 'sso' } });
      return reply.status(200).send();
    } catch (err) {
      if (err instanceof LogoutTokenError) {
        req.log.warn({ reason: err.message }, 'a logout token was refused');
        return reply.status(400).send({ error: 'invalid_request' });
      }
      if (!(err instanceof OidcUnavailableError)) throw err;
      req.log.warn({ reason: err.message }, 'a logout token could not be checked');
      return reply.status(503).send({ error: 'unavailable' });
    }
  });
}

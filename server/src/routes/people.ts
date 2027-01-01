import type { FastifyInstance, FastifyRequest } from 'fastify';
import { attachSession, body, ifMatch, pageQuery, withEtag, type AppContext } from '../context.ts';
import type { ServerSettings } from '../domain/types.ts';
import { newPersonInput, ownPasswordInput, passwordInput, personInput, setupInput, signInInput } from '../domain/validation.ts';
import { HttpError } from '../http.ts';
import { actorOf, needs, signInMode } from '../security/access.ts';
import { sameSecret } from '../security/crypto.ts';
import { AttemptLimiter } from '../security/limiter.ts';
import { getDummyHash, hashPassword, verifyPassword } from '../security/password.ts';
import { SIGNED_OUT_COOKIE, setFlag } from './sso.ts';
import { parseCookies, SESSION_COOKIE, SESSION_HOURS } from '../security/sessions.ts';

type Params = { id: string };
const FEW = { config: { rateLimit: { max: 10, timeWindow: 60_000 } } };

export async function registerPeopleRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { config, people, sessions, audit } = ctx;
  const limiter = new AttemptLimiter();
  const now = () => new Date(ctx.store.now());

  /** Refuses for a while after too many wrong passwords, tokens or codes from one address or for one account. */
  const attempt = async <T>(keys: string[], check: () => Promise<T | null>, refuse: () => Error): Promise<T> => {
    if (keys.some((k) => limiter.blocked(k, now()))) throw new HttpError(429, 'too_many_attempts');
    const result = await check();
    if (result === null) {
      keys.forEach((k) => limiter.fail(k, now()));
      throw refuse();
    }
    keys.forEach((k) => limiter.succeed(k));
    return result;
  };
  /** With only single sign-on there are no passwords here, and people are added and removed in the provider. */
  const localLogin = () => {
    if (!config.localLogin) throw new HttpError(404, 'local_login_off');
  };
  const anonymous = (req: FastifyRequest) => ({ ...actorOf(req), kind: 'open' as const });

  // Signing in and out ---------------------------------------------------------------------------------------------

  app.post('/api/v1/setup', needs('public', FEW), async (req, reply) => {
    localLogin();
    const input = body(setupInput, req.body);
    if (people.any()) throw new HttpError(409, 'already_set_up');
    // The administrator token is as good as the code: it already gives every right.
    if (req.auth?.kind !== 'token') {
      await attempt(
        [`ip:${req.ip}`],
        async () => (ctx.setupCode && sameSecret(input.code.trim(), ctx.setupCode) ? true : null),
        () => {
          audit.write(anonymous(req), 'setup.failed');
          return new HttpError(403, 'setup_code');
        },
      );
    }
    const passwordHash = await hashPassword(input.password);
    if (people.any()) throw new HttpError(409, 'already_set_up');
    const person = ctx.record(
      req,
      'person.created',
      () => people.create({ email: input.email, name: input.name, role: 'admin', passwordHash }),
      (p) => ({ id: p.id, name: p.name, details: { role: p.role } }),
    );
    sessions.endTokenSessions();
    attachSession(reply, config, sessions.create(person.id));
    reply.status(201);
    return person;
  });

  app.post('/api/v1/session', needs('public', FEW), async (req, reply) => {
    localLogin();
    const mode = signInMode(config, people);
    if (mode === 'open') return reply.status(204).send();
    const input = body(signInInput, req.body);
    if ('token' in input) {
      await attempt(
        [`ip:${req.ip}`],
        async () => (config.adminToken && sameSecret(input.token, config.adminToken) ? true : null),
        () => {
          audit.write(anonymous(req), 'sign_in.failed');
          return new HttpError(401, 'wrong_token');
        },
      );
      if (mode !== 'token') throw new HttpError(409, 'token_for_programs');
      audit.write({ kind: 'token', id: null, name: '', address: req.ip }, 'sign_in');
      attachSession(reply, config, sessions.create(null));
      return reply.status(204).send();
    }
    const person = people.byEmail(input.email);
    await attempt(
      [`ip:${req.ip}`, `email:${input.email}`],
      async () => {
        // The same work for an unknown address, so that the time does not tell which accounts exist.
        const right = await verifyPassword(input.password, person?.passwordHash ?? (await getDummyHash()));
        return right && person && !person.closed ? person : null;
      },
      () => {
        // What was typed is not kept: people sometimes type their password in the wrong field.
        audit.write(anonymous(req), 'sign_in.failed', { id: person?.id, name: person?.name });
        return new HttpError(401, 'wrong_password');
      },
    );
    audit.write({ kind: 'person', id: person!.id, name: person!.name, address: req.ip }, 'sign_in');
    attachSession(reply, config, sessions.create(person!.id));
    return reply.status(204).send();
  });

  app.delete('/api/v1/session', needs('public'), async (req, reply) => {
    if (req.auth?.sessionHash) audit.write(actorOf(req), 'sign_out');
    sessions.end(parseCookies(req.headers.cookie)[SESSION_COOKIE]);
    attachSession(reply, config, null);
    if (ctx.oidc) setFlag(reply, ctx, SIGNED_OUT_COOKIE, '1', 600);
    // Signing out at the provider too: the page goes to this address, and the provider sends the person back.
    const signOutUrl = req.auth?.idToken ? await ctx.oidc?.signOutUrl(req.auth.idToken) : null;
    if (signOutUrl) return { signOutUrl };
    return reply.status(204).send();
  });

  app.put('/api/v1/me/password', needs('signedIn'), async (req, reply) => {
    localLogin();
    const me = req.auth?.person;
    if (!me) throw new HttpError(409, 'people_only');
    const input = body(ownPasswordInput, req.body);
    await attempt(
      [`person:${me.id}`],
      async () => ((await verifyPassword(input.current, people.passwordHash(me.id))) ? true : null),
      () => new HttpError(400, 'current_password'),
    );
    const hash = await hashPassword(input.password);
    ctx.record(
      req,
      'password.changed',
      () => {
        people.setPassword(me.id, hash);
        sessions.endOf(me.id, req.auth!.sessionHash);
      },
      () => ({ id: me.id, name: me.name }),
    );
    return reply.status(204).send();
  });

  // People ---------------------------------------------------------------------------------------------------------

  app.get('/api/v1/people', needs('audit'), async (req) => {
    const { limit, cursor } = pageQuery(req);
    return people.list(limit, cursor);
  });

  app.get<{ Params: Params }>('/api/v1/people/:id', needs('audit'), async (req, reply) => withEtag(reply, people.get(req.params.id)));

  app.post('/api/v1/people', needs('admin'), async (req, reply) => {
    localLogin();
    const input = body(newPersonInput, req.body);
    // The first person must be able to sign in and manage the others, so it is made with POST /setup.
    if (!people.any()) throw new HttpError(409, 'setup_required');
    const passwordHash = await hashPassword(input.password);
    const person = ctx.record(
      req,
      'person.created',
      () => people.create({ email: input.email, name: input.name, role: input.role, passwordHash }),
      (p) => ({ id: p.id, name: p.name, details: { role: p.role } }),
    );
    reply.status(201);
    return withEtag(reply, person);
  });

  app.put<{ Params: Params }>('/api/v1/people/:id', needs('admin'), async (req, reply) => {
    const input = body(personInput, req.body);
    const before = people.get(req.params.id);
    const action = before.closed === input.closed ? 'person.changed' : input.closed ? 'person.closed' : 'person.opened';
    const person = ctx.record(
      req,
      action,
      () => {
        const p = people.update(before.id, input, ifMatch(req));
        if (p.closed) sessions.endOf(p.id);
        return p;
      },
      (p) => ({
        id: p.id,
        name: p.name,
        details: {
          ...(before.role !== p.role ? { from: before.role, to: p.role } : {}),
          ...(before.name !== p.name || before.email !== p.email ? { fields: (['name', 'email'] as const).filter((k) => before[k] !== p[k]) } : {}),
        },
      }),
    );
    return withEtag(reply, person);
  });

  app.put<{ Params: Params }>('/api/v1/people/:id/password', needs('admin'), async (req, reply) => {
    localLogin();
    const { password } = body(passwordInput, req.body);
    const person = people.get(req.params.id);
    const hash = await hashPassword(password);
    ctx.record(
      req,
      'password.reset',
      () => {
        people.setPassword(person.id, hash);
        sessions.endOf(person.id, req.auth!.sessionHash);
      },
      () => ({ id: person.id, name: person.name }),
    );
    return reply.status(204).send();
  });

  // The audit log and the settings ---------------------------------------------------------------------------------

  app.get('/api/v1/audit', needs('audit'), async (req) => {
    const { limit, cursor } = pageQuery(req);
    return audit.list(limit, cursor);
  });

  app.get('/api/v1/settings', needs('audit'), async (): Promise<ServerSettings> => ({
    publicUrl: config.publicUrl,
    allowedHosts: config.allowedHosts,
    trustProxy: config.trustProxy,
    cookieSecure: config.cookieSecure,
    adminTokenSet: config.adminToken !== null,
    oidcIssuer: config.oidc?.issuer ?? null,
    localLogin: config.localLogin,
    secretKeySet: config.secretKey !== null,
    allowPrivateNetworks: config.allowPrivateNetworks,
    endpointAllowList: [...config.endpointAllowList.hosts, ...config.endpointAllowList.cidrs.map((c) => `${c.address}/${c.prefix}`)],
    maxTimeoutMs: config.maxTimeoutMs,
    maxResponseBytes: config.maxResponseBytes,
    judgeEnabled: config.judgeEnabled,
    auditRetentionDays: config.auditRetentionDays,
    sessionHours: SESSION_HOURS,
    summaryOrigin: config.summaryOrigin,
  }));
}

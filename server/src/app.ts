// The server: the web interface with strict security headers and the versioned API under /api/v1.
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import rateLimit from '@fastify/rate-limit';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ZodError } from 'zod';
import { APP_VERSION, type Config } from './config.ts';
import type { AppContext } from './context.ts';
import { transaction, type Db } from './db/database.ts';
import { createTransport, type Transport } from './adapters/transport.ts';
import type { AnswerJudge, RetrievalAdapter } from './adapters/types.ts';
import type { Endpoint, Judge } from './domain/types.ts';
import { CSRF_HEADER, CSRF_VALUE, HttpError, languageOf, messageFor } from './http.ts';
import { registerAdminRoutes } from './routes/admin.ts';
import { registerBaselineRoutes } from './routes/baselines.ts';
import { registerDatasetRoutes } from './routes/datasets.ts';
import { registerEndpointRoutes } from './routes/endpoints.ts';
import { registerMetaRoutes } from './routes/meta.ts';
import { registerPeopleRoutes } from './routes/people.ts';
import { registerTokenRoutes } from './routes/tokens.ts';
import { registerRunRoutes } from './routes/runs.ts';
import { registerSummaryRoutes, summaryCors } from './routes/summary.ts';
import { registerBackchannelLogout, registerSsoRoutes } from './routes/sso.ts';
import { actorOf, authenticate, authorise, needs, signInMode, type Access } from './security/access.ts';
import { SecretBox } from './security/crypto.ts';
import { OidcClient } from './security/oidc.ts';
import { Sessions } from './security/sessions.ts';
import { Audit } from './services/audit.ts';
import { People } from './services/people.ts';
import { ProgramTokens } from './services/tokens.ts';
import { Runner } from './services/runner.ts';
import { Store } from './services/store.ts';

export interface AppDeps {
  config: Config;
  db: Db;
  logger?: boolean | object;
  now?: () => Date;
  /** Outbound HTTP; tests give a stand-in. Defaults to the guarded transport of the config's network policy. */
  transport?: Transport;
  judgeFactory?: (judge: Judge, secret: string | null) => AnswerJudge;
  adapterFactory?: (endpoint: Endpoint, secret: string | null) => RetrievalAdapter;
}

export const CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

export const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy': CONTENT_SECURITY_POLICY,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

const pathOf = (url: string) => url.split('?')[0] ?? '';
/** Of one client address. */
export const REQUESTS_PER_MINUTE = 1200;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function hostnameOf(host: string | undefined): string {
  const h = (host ?? '').trim().toLowerCase();
  if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1);
  return h.split(':')[0] ?? '';
}

/** DNS rebinding protection: the Host header must name this app. */
export function hostAllowed(config: Config, host: string | undefined, signIn: boolean): boolean {
  const name = hostnameOf(host);
  if (config.allowedHosts.length) return config.allowedHosts.includes(name) || config.allowedHosts.includes('*');
  if (config.publicUrl && new URL(config.publicUrl).hostname.toLowerCase() === name) return true;
  // Another site cannot use the cookie or the token under its own name, so signing in is protection enough.
  if (signIn) return true;
  return LOCAL_HOSTS.has(name);
}

/** A route of the API with what it needs, for checking all of them in the tests. */
export interface ApiRoute {
  method: string;
  url: string;
  access: Access;
}

export async function buildApp(deps: AppDeps): Promise<{ app: FastifyInstance; ctx: AppContext; routes: ApiRoute[] }> {
  const { config } = deps;
  const app = Fastify({
    // The access log never contains credentials or session cookies.
    logger: deps.logger
      ? {
          ...(typeof deps.logger === 'object' ? deps.logger : {}),
          redact: ['req.headers.authorization', 'req.headers.cookie'],
          serializers: {
            // As Fastify writes a request, but without the code and the state that single sign-on has in the address.
            req: (req: FastifyRequest) => ({
              method: req.method,
              url: req.url.startsWith('/auth/') ? pathOf(req.url) : req.url,
              host: req.host,
              remoteAddress: req.ip,
            }),
          },
        }
      : false,
    bodyLimit: 1024 * 1024,
    // One hop: the address that the proxy itself saw, never what the client claims before it.
    trustProxy: config.trustProxy ? (_address: string, hop: number) => hop === 0 : false,
  });
  const box = config.secretKey ? new SecretBox(config.secretKey) : null;
  const store = new Store(deps.db, box, deps.now);
  const transport = deps.transport ?? createTransport({ allowPrivateNetworks: config.allowPrivateNetworks, allowList: config.endpointAllowList });
  const runner = new Runner({
    store,
    config,
    transport,
    judgeFactory: deps.judgeFactory,
    adapterFactory: deps.adapterFactory,
    log: deps.logger ? { info: (o, m) => app.log.info(o, m), warn: (o, m) => app.log.warn(o, m) } : undefined,
  });
  const sessions = new Sessions(deps.db, deps.now);
  const people = new People(deps.db, deps.now);
  const tokens = new ProgramTokens(deps.db, deps.now);
  const audit = new Audit(deps.db, deps.now);
  const oidc = config.oidc ? new OidcClient(config.oidc, deps.now) : null;
  const ctx: AppContext = {
    config,
    store,
    runner,
    transport,
    sessions,
    people,
    tokens,
    audit,
    oidc,
    setupCode: config.localLogin ? (config.setupCode ?? (config.adminToken ? null : randomBytes(9).toString('base64url'))) : null,
    record: (req, action, work, target) =>
      transaction(deps.db, () => {
        const result = work();
        audit.write(actorOf(req), action, target(result));
        return result;
      }),
    appVersion: APP_VERSION,
  };
  store.failInterruptedRuns();
  // The administrator token may have changed since these sessions started.
  sessions.endTokenSessions();
  sessions.endUnavailable(oidc !== null, config.localLogin);
  audit.prune(config.auditRetentionDays);
  app.addHook('onClose', async () => {
    for (const run of store.listRuns(200).items) if (runner.isActive(run.id)) runner.cancel(run.id);
    await runner.waitAll();
  });

  app.addHook('onSend', async (req, reply, payload) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!reply.hasHeader(k)) reply.header(k, v);
    if (pathOf(req.url).startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    // Also on errors, so that the other page can tell that one has to sign in.
    reply.headers(summaryCors(config.summaryOrigin, req.method, pathOf(req.url), req.headers.origin));
    return payload;
  });

  app.setErrorHandler((err: unknown, req: FastifyRequest, reply: FastifyReply) => {
    const language = languageOf(req);
    const send = (status: number, code: string, extra: Record<string, unknown> = {}) =>
      reply.status(status).type('application/json; charset=utf-8').send({ error: code, message: messageFor(code, language), ...extra });
    if (err instanceof ZodError) {
      return send(400, 'validation', { issues: err.issues.map((i) => ({ path: i.path.map(String).join('.'), message: i.message })) });
    }
    if (err instanceof HttpError) {
      if (err.statusCode === 401) reply.header('WWW-Authenticate', 'Bearer realm="rag-quality-studio"');
      return send(err.statusCode, err.code, { ...(err.detail ? { detail: err.detail } : {}), ...(err.issues ? { issues: err.issues } : {}) });
    }
    const e = err as { statusCode?: number; code?: string; message?: string };
    if (e.code === 'FST_ERR_CTP_BODY_TOO_LARGE') return send(413, 'too_large');
    if (e.code === 'FST_ERR_CTP_INVALID_JSON_BODY' || e.code === 'FST_ERR_CTP_EMPTY_JSON_BODY' || (e.statusCode === 400 && /JSON/.test(e.message ?? ''))) {
      return send(400, 'invalid_json');
    }
    if (e.statusCode === 429) return send(429, 'rate_limited');
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) return send(e.statusCode, 'validation', { detail: e.message });
    req.log.error(err);
    return send(500, 'internal');
  });

  const routes: ApiRoute[] = [];
  app.addHook('onRoute', (route) => {
    if (!route.url.startsWith('/api/')) return;
    const access = route.config?.access;
    if (!access) throw new Error(`The route ${String(route.method)} ${route.url} does not say who may use it`);
    for (const method of [route.method].flat()) routes.push({ method, url: route.url, access });
  });

  // The limit of a client address, before anything else is done for a request. Some routes have a lower limit of their own.
  await app.register(rateLimit, {
    max: REQUESTS_PER_MINUTE,
    timeWindow: 60_000,
    errorResponseBuilder: () => new HttpError(429, 'rate_limited'),
  });

  app.decorateRequest('auth', null);
  app.addHook('onRequest', async (req, reply) => {
    // The provider can use an address inside the network, and its signed token is the authorization.
    if (pathOf(req.url) === '/auth/oidc/backchannel-logout') return;
    if (!hostAllowed(config, req.headers.host, signInMode(config, people) !== 'open')) {
      if (pathOf(req.url).startsWith('/api/')) throw new HttpError(403, 'forbidden_host');
      return reply.status(403).type('text/plain; charset=utf-8').send('This host name is not allowed. Set ALLOWED_HOSTS or PUBLIC_URL.');
    }
  });
  // Who sends the request is checked after the limit, so that tokens cannot be tried without end, and before the body is read.
  app.addHook('preParsing', async (req) => {
    const access = req.routeOptions.config.access;
    if (!access) return;
    req.auth = authenticate(req, config, people, sessions, tokens);
    if (!req.auth && access !== 'public') throw new HttpError(401, 'unauthorized');
    // Browsers cannot send this header cross-site without CORS (which is enabled only for reading the summary), so a page elsewhere cannot make
    // changes through a signed-in browser or a browser on the same machine. Programs with the bearer token need none.
    const write = !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase());
    if (write && !req.auth?.bearer && req.headers[CSRF_HEADER] !== CSRF_VALUE) throw new HttpError(403, 'forbidden');
    authorise(access, req.auth);
  });

  await registerMetaRoutes(app, ctx);
  await registerPeopleRoutes(app, ctx);
  await registerTokenRoutes(app, ctx);
  await registerDatasetRoutes(app, ctx);
  await registerEndpointRoutes(app, ctx);
  await registerRunRoutes(app, ctx);
  await registerBaselineRoutes(app, ctx);
  await registerSummaryRoutes(app, ctx);
  await registerAdminRoutes(app, ctx);

  // Both in a scope of their own: one answers errors with a page, and only the other reads a form.
  if (oidc) await app.register(async (scope) => registerSsoRoutes(scope, ctx, oidc));
  await app.register(async (scope) => registerBackchannelLogout(scope, ctx, oidc));

  // The container health check calls this every 30 seconds; keep it out of the request log.
  app.get('/healthz', { logLevel: 'warn', config: { rateLimit: false } }, async () => ({ status: 'ok' }));

  app.all('/api/*', needs('signedIn'), async () => {
    throw new HttpError(404, 'not_found');
  });

  if (config.clientDir && existsSync(join(config.clientDir, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: config.clientDir,
      wildcard: false,
      index: false,
      cacheControl: false,
      setHeaders: (reply, path) => {
        if (/[\\/]assets[\\/]/.test(path)) reply.header('Cache-Control', 'public, max-age=31536000, immutable');
        else if (/(index\.html|theme-init\.js)$/.test(path)) reply.header('Cache-Control', 'no-cache');
      },
    });
    app.get('/', (_req, reply) => reply.header('Cache-Control', 'no-cache').type('text/html; charset=utf-8').sendFile('index.html'));
  }

  // The client uses hash addresses (#/runs), so any other path is a missing file.
  app.setNotFoundHandler((req, reply) => {
    if (pathOf(req.url).startsWith('/api/')) {
      return reply.status(404).send({ error: 'not_found', message: messageFor('not_found', languageOf(req)) });
    }
    return reply.status(404).type('text/plain; charset=utf-8').send('Not found');
  });

  return { app, ctx, routes };
}

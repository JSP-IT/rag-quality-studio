import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { APP_ID } from '../config.ts';
import { body, type AppContext } from '../context.ts';
import type { AppInfo } from '../domain/types.ts';
import { HttpError } from '../http.ts';
import { openApiDocument } from '../openapi.ts';
import { sameSecret } from '../security/crypto.ts';
import { parseCookies, SESSION_COOKIE, SESSION_HOURS } from '../security/sessions.ts';

export async function registerMetaRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { config, store, sessions } = ctx;
  const document = openApiDocument(ctx.appVersion);

  app.get('/api/v1/openapi.json', async () => document);

  app.get('/api/v1/info', async (req): Promise<AppInfo> => {
    const bearer = /^Bearer\s+(.+)$/i.exec(String(req.headers.authorization ?? ''))?.[1]?.trim() ?? '';
    const authenticated =
      !config.adminToken || sessions.valid(parseCookies(req.headers.cookie)[SESSION_COOKIE]) || (bearer !== '' && sameSecret(bearer, config.adminToken));
    return {
      app: APP_ID,
      version: ctx.appVersion,
      // The installation id is shown only to people who may use the app.
      installationId: authenticated ? store.installationId() : '',
      authRequired: config.adminToken !== null,
      authenticated,
      judgeEnabled: config.judgeEnabled,
      secretsAvailable: store.secretsAvailable,
      allowPrivateNetworks: config.allowPrivateNetworks,
    };
  });

  const cookie = (value: string, maxAge: number) =>
    [`${SESSION_COOKIE}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAge}`, ...(config.cookieSecure ? ['Secure'] : [])].join('; ');

  app.post(
    '/api/v1/session',
    { config: { rateLimit: { max: 10, timeWindow: 60_000 } } },
    async (req, reply) => {
      const { token } = body(z.object({ token: z.string().min(1).max(1000) }), req.body);
      if (!config.adminToken) return reply.status(204).send();
      if (!sameSecret(token, config.adminToken)) throw new HttpError(401, 'unauthorized');
      reply.header('Set-Cookie', cookie(sessions.create(), SESSION_HOURS * 3600));
      return reply.status(204).send();
    },
  );

  app.delete('/api/v1/session', async (req, reply) => {
    sessions.end(parseCookies(req.headers.cookie)[SESSION_COOKIE]);
    reply.header('Set-Cookie', cookie('', 0));
    return reply.status(204).send();
  });
}

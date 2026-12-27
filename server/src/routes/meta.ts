import type { FastifyInstance } from 'fastify';
import { APP_ID } from '../config.ts';
import type { AppContext } from '../context.ts';
import { permissionsOf } from '../domain/roles.ts';
import type { AppInfo } from '../domain/types.ts';
import { openApiDocument } from '../openapi.ts';
import { needs, signInMode } from '../security/access.ts';

export async function registerMetaRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { config, store, people } = ctx;
  const document = openApiDocument(ctx.appVersion);

  app.get('/api/v1/openapi.json', needs('public'), async () => document);

  app.get('/api/v1/info', needs('public'), async (req): Promise<AppInfo> => {
    const auth = req.auth;
    const signIn = signInMode(config, people);
    return {
      app: APP_ID,
      version: ctx.appVersion,
      // The installation id is shown only to people who may use the app.
      installationId: auth ? store.installationId() : '',
      authRequired: signIn !== 'open',
      authenticated: auth !== null,
      signIn,
      person: auth?.person ?? null,
      permissions: auth ? permissionsOf(auth.role) : [],
      judgeEnabled: config.judgeEnabled,
      secretsAvailable: store.secretsAvailable,
      allowPrivateNetworks: config.allowPrivateNetworks,
    };
  });
}

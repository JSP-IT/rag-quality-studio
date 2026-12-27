import type { FastifyInstance } from 'fastify';
import { APP_ID } from '../config.ts';
import type { AppContext } from '../context.ts';
import { permissionsOf } from '../domain/roles.ts';
import type { AppInfo } from '../domain/types.ts';
import { openApiDocument } from '../openapi.ts';
import { needs, signInMode } from '../security/access.ts';
import { parseCookies } from '../security/sessions.ts';
import { AUTO_COOKIE, LANGUAGE_COOKIE, languageFrom, setFlag, SIGNED_OUT_COOKIE } from './sso.ts';

export async function registerMetaRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const { config, store, people } = ctx;
  const document = openApiDocument(ctx.appVersion);

  app.get('/api/v1/openapi.json', needs('public'), async () => document);

  app.get('/api/v1/info', needs('public'), async (req, reply): Promise<AppInfo> => {
    const auth = req.auth;
    const signIn = signInMode(config, people);
    const cookies = parseCookies(req.headers.cookie);
    const signedOut = !auth && SIGNED_OUT_COOKIE in cookies;
    // With no other way in, the page goes straight to single sign-on. It stays when the person has just signed out, or was
    // sent there less than a minute ago.
    const ssoAuto = signIn === 'sso' && !auth && !signedOut && !(AUTO_COOKIE in cookies);
    if (ssoAuto) setFlag(reply, ctx, AUTO_COOKIE, '1', 60);
    const language = auth ? languageFrom(cookies[LANGUAGE_COOKIE]) : null;
    if (language) setFlag(reply, ctx, LANGUAGE_COOKIE, '', 0);
    return {
      app: APP_ID,
      version: ctx.appVersion,
      // The installation id is shown only to people who may use the app.
      installationId: auth ? store.installationId() : '',
      authRequired: signIn !== 'open',
      authenticated: auth !== null,
      signIn,
      person: auth?.person ? { ...auth.person, sso: people.get(auth.person.id).sso, hasPassword: config.localLogin && people.passwordHash(auth.person.id) !== null } : null,
      program: auth?.program ? { id: auth.program.id, name: auth.program.name, role: auth.program.role, expiresAt: auth.program.expiresAt } : null,
      permissions: auth ? permissionsOf(auth.role) : [],
      sso: config.oidc ? { providerName: config.oidc.providerName } : null,
      ssoAuto,
      signedOut,
      ...(language ? { language } : {}),
      judgeEnabled: config.judgeEnabled,
      secretsAvailable: store.secretsAvailable,
      allowPrivateNetworks: config.allowPrivateNetworks,
    };
  });
}

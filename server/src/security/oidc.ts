// Single sign-on with an OpenID Connect provider, such as Keycloak: the authorization code flow with PKCE, state and nonce
// (openid-client), and the provider's logout tokens (jose). The provider's address comes from the settings of the server,
// so the rules for the addresses of endpoints do not apply to it, and it may be in a private network.
import { hkdfSync } from 'node:crypto';
import { createRemoteJWKSet, errors, jwtVerify, type JWTPayload } from 'jose';
import * as oidc from 'openid-client';
import type { OidcConfig } from '../config.ts';
import type { Role } from '../domain/roles.ts';
import type { Language } from '../domain/types.ts';
import { SecretBox } from './crypto.ts';
import type { ProviderLogout } from './sessions.ts';

/** A person as the provider describes them in a verified token. */
export interface Identity {
  subject: string;
  email: string;
  emailVerified: boolean;
  name: string;
  /** The level here, from `resource_access.<client id>.roles`; null when the person has none. */
  role: Role | null;
}

/** The provider could not be reached; the person should try again later. */
export class OidcUnavailableError extends Error {}

/** A logout token that is not valid. The message tells why, and nothing of what the token has. */
export class LogoutTokenError extends Error {}

const LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';
const ALGORITHMS = ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'EdDSA'];

/** From least to most privileged: when a token has several levels, the last one counts. */
const RANKED: readonly Role[] = ['viewer', 'auditor', 'operator', 'admin'];

/** The most privileged level that the names have. Case does not matter, and unknown names are ignored. */
export function roleFrom(names: unknown): Role | null {
  if (!Array.isArray(names)) return null;
  const known = names.filter((n): n is string => typeof n === 'string').map((n) => n.trim().toLowerCase());
  return RANKED.findLast((role) => known.includes(role)) ?? null;
}

export function identityFrom(claims: Record<string, unknown>, clientId: string): Identity {
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const access = claims.resource_access as Record<string, { roles?: unknown } | undefined> | undefined;
  return {
    subject: text(claims.sub),
    email: text(claims.email).toLowerCase(),
    // Some providers send it as text.
    emailVerified: claims.email_verified === true || claims.email_verified === 'true',
    name: text(claims.name) || text(claims.preferred_username),
    role: roleFrom(access?.[clientId]?.roles),
  };
}

/** A local path to return to: it starts with a single "/". Anything else gives "/". */
export function safeNext(next: unknown): string {
  if (typeof next !== 'string' || !/^\/(?![/\\])/.test(next) || next.length > 1000) return '/';
  return /[\u0000-\u001F\u007F]/.test(next) ? '/' : next;
}

/** A sign-in that waits for the person to return from the provider. */
export interface PendingSignIn {
  state: string;
  nonce: string;
  verifier: string;
  next: string;
  language: Language | null;
  expires: number;
}

export const PENDING_SECONDS = 600;

export class OidcClient {
  readonly settings: OidcConfig;
  readonly #now: () => Date;
  readonly #box: SecretBox;
  #configuration: Promise<oidc.Configuration> | null = null;
  #keys: ReturnType<typeof createRemoteJWKSet> | null = null;

  constructor(settings: OidcConfig, now: () => Date = () => new Date()) {
    this.settings = settings;
    this.#now = now;
    this.#box = new SecretBox(Buffer.from(hkdfSync('sha256', settings.clientSecret, 'rag-quality-studio', 'pending sign-in', 32)));
  }

  /** Discovery happens at the first use and again until it works, so the server can start before the provider. */
  async #discover(): Promise<oidc.Configuration> {
    const { issuer, clientId, clientSecret } = this.settings;
    // The signature of the ID token is checked too, although it comes straight from the provider.
    const execute = [oidc.enableNonRepudiationChecks];
    // loadConfig accepts http only on this computer, or when the administrator allows it.
    if (issuer.startsWith('http://')) execute.push(oidc.allowInsecureRequests);
    this.#configuration ??= oidc.discovery(new URL(issuer), clientId, clientSecret, undefined, { execute, timeout: 10 });
    try {
      return await this.#configuration;
    } catch (err) {
      this.#configuration = null;
      throw new OidcUnavailableError(`Discovery failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Starts a sign-in: the provider's address to go to, and a sealed value for a cookie until the person returns. */
  async start(next: string, language: Language | null): Promise<{ url: string; pending: string }> {
    const config = await this.#discover();
    const pending: PendingSignIn = {
      state: oidc.randomState(),
      nonce: oidc.randomNonce(),
      verifier: oidc.randomPKCECodeVerifier(),
      next,
      language,
      expires: this.#now().getTime() + PENDING_SECONDS * 1000,
    };
    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: this.settings.redirectUri,
      scope: 'openid profile email',
      state: pending.state,
      nonce: pending.nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(pending.verifier),
      code_challenge_method: 'S256',
      ...(language ? { ui_locales: language } : {}),
    });
    return { url: url.href, pending: this.#box.encrypt(JSON.stringify(pending), 'pending') };
  }

  /** Opens the value of the cookie; null when it is missing, changed or older than ten minutes. */
  open(sealed: string | undefined): PendingSignIn | null {
    if (!sealed) return null;
    try {
      const pending = JSON.parse(this.#box.decrypt(sealed, 'pending')) as PendingSignIn;
      return pending.expires > this.#now().getTime() ? pending : null;
    } catch {
      return null;
    }
  }

  /** Changes the code for the ID token, which is checked for its signature, issuer, audience, expiry and nonce. */
  async finish(query: string, pending: PendingSignIn): Promise<{ identity: Identity; idToken: string; sid: string }> {
    const config = await this.#discover();
    const url = new URL(this.settings.redirectUri);
    url.search = query;
    const tokens = await oidc.authorizationCodeGrant(config, url, {
      pkceCodeVerifier: pending.verifier,
      expectedState: pending.state,
      expectedNonce: pending.nonce,
      idTokenExpected: true,
    });
    const claims = tokens.claims();
    if (!claims || !tokens.id_token) throw new Error('The provider sent no ID token');
    return { identity: identityFrom(claims, this.settings.clientId), idToken: tokens.id_token, sid: typeof claims.sid === 'string' ? claims.sid : '' };
  }

  /** The provider's address for signing out, or null when it has none or does not answer. */
  async signOutUrl(idToken: string): Promise<string | null> {
    try {
      const config = await this.#discover();
      if (!config.serverMetadata().end_session_endpoint) return null;
      return oidc.buildEndSessionUrl(config, { id_token_hint: idToken, post_logout_redirect_uri: this.settings.postLogoutRedirectUri }).href;
    } catch {
      return null;
    }
  }

  /**
   * Checks a logout token (OpenID Connect Back-Channel Logout 1.0). The required event and the refused nonce keep ID and
   * access tokens out. Throws LogoutTokenError when it is not valid, and OidcUnavailableError when that cannot be checked.
   */
  async verifyLogoutToken(token: string): Promise<ProviderLogout> {
    const metadata = (await this.#discover()).serverMetadata();
    if (!metadata.jwks_uri) throw new OidcUnavailableError('The provider publishes no keys');
    // Kept, so tokens with an unknown key make the server fetch the keys again at most every 30 seconds.
    this.#keys ??= createRemoteJWKSet(new URL(metadata.jwks_uri));
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(token, this.#keys, {
        issuer: metadata.issuer,
        audience: this.settings.clientId,
        algorithms: ALGORITHMS,
        requiredClaims: ['exp', 'iat'],
        clockTolerance: 30,
        // Also refuses a token that is dated in the future.
        maxTokenAge: '1h',
        currentDate: this.#now(),
      }));
    } catch (err) {
      const { JOSEError, JWKSInvalid, JWKSTimeout } = errors;
      // A plain JOSEError means that the keys did not come with status 200. What is not from jose is the network.
      if (!(err instanceof JOSEError) || err.code === JOSEError.code || err instanceof JWKSTimeout || err instanceof JWKSInvalid) {
        throw new OidcUnavailableError('The keys of the provider cannot be fetched');
      }
      throw new LogoutTokenError(err.message);
    }
    const event = (payload.events as Record<string, unknown> | null | undefined)?.[LOGOUT_EVENT];
    if (typeof event !== 'object' || event === null) throw new LogoutTokenError('not a logout token');
    if ('nonce' in payload) throw new LogoutTokenError('a logout token has no nonce');
    const { sid = '', sub = '' } = payload;
    if (typeof sid !== 'string' || typeof sub !== 'string' || !(sid || sub)) throw new LogoutTokenError('no session and no person');
    return { sid, subject: sub };
  }
}

// Settings from the environment. With no settings at all the app runs on 127.0.0.1, keeps its SQLite database in
// .local/ (in the Docker image: /data), stores no endpoint credentials (there is no key), refuses private and loopback
// endpoint addresses, and keeps the model-based answer evaluation off.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllowList, type AllowList } from './security/ssrf.ts';

/** Single sign-on with an OpenID Connect provider, such as Keycloak. */
export interface OidcConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** The name of the provider on the sign-in button; null: a translated "single sign-on". */
  providerName: string | null;
  redirectUri: string;
  postLogoutRedirectUri: string;
}

export interface Config {
  host: string;
  port: number;
  databasePath: string;
  /** Directory with the built web client, or null to serve the API only. */
  clientDir: string | null;
  /** 32-byte key that encrypts stored endpoint and judge credentials (AES-256-GCM); null: no credentials can be stored. */
  secretKey: Buffer | null;
  /** Programs send this as a bearer token and have the rights of an administrator. Also for the first sign-in. */
  adminToken: string | null;
  /** The code that makes the first administrator, given beforehand; null: the server makes one and writes it to the log. */
  setupCode: string | null;
  /** Single sign-on; null: people have passwords here. */
  oidc: OidcConfig | null;
  /** People can also sign in with a password. Always true without single sign-on. */
  localLogin: boolean;
  /** Exactly one reverse proxy is in front: the last address of X-Forwarded-For is the person's own. */
  trustProxy: boolean;
  /** How long the entries of the audit log are kept. */
  auditRetentionDays: number;
  cookieSecure: boolean;
  /** Host names the app answers to (DNS rebinding protection); empty: see allowedHostsFor. */
  allowedHosts: string[];
  publicUrl: string | null;
  /** The one other origin whose pages may read the summary with the person's session; null: none. */
  summaryOrigin: string | null;
  allowPrivateNetworks: boolean;
  endpointAllowList: AllowList;
  /** Upper limits for the per-endpoint timeout and response size. */
  maxTimeoutMs: number;
  maxResponseBytes: number;
  /** The optional model-based ("LLM judge") answer evaluation. Off unless JUDGE_ENABLED is true. */
  judgeEnabled: boolean;
  logLevel: string;
}

export const APP_ID = 'rag-quality-studio';
export const APP_NAME = 'RAG Quality Studio';

/** The version, from the nearest server package.json above this module (sources and the compiled dist alike). */
export const APP_VERSION: string = (() => {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: string; version?: string };
      if (pkg.name === `@${APP_ID}/server` && pkg.version) return pkg.version;
    } catch {
      // No package.json here: look one level up.
    }
    dir = dirname(dir);
  }
  return '0.0.0';
})();

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

function int(name: string, value: string | undefined, fallback: number, min: number, max: number, errors: string[]): number {
  if (value === undefined || value.trim() === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    errors.push(`${name} must be a whole number between ${min} and ${max}`);
    return fallback;
  }
  return n;
}

/** A secret from NAME, or from the file named by NAME_FILE. */
function secret(env: NodeJS.ProcessEnv, name: string, errors: string[]): string {
  const direct = env[name]?.trim();
  if (direct) return direct;
  const file = env[`${name}_FILE`]?.trim();
  if (!file) return '';
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    errors.push(`${name}_FILE: cannot read ${file}`);
    return '';
  }
}

/** SECRET_KEY: 32 bytes as base64 (openssl rand -base64 32) or as 64 hexadecimal characters. */
export function parseSecretKey(value: string): Buffer | null {
  if (/^[0-9a-fA-F]{64}$/.test(value)) return Buffer.from(value, 'hex');
  if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) {
    const bytes = Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
    if (bytes.length === 32) return bytes;
  }
  return null;
}

function publicUrlOf(value: string | undefined, errors: string[]): string | null {
  const v = value?.trim().replace(/\/+$/, '');
  if (!v) return null;
  try {
    const url = new URL(v);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') errors.push('PUBLIC_URL must start with https:// or http://');
  } catch {
    errors.push('PUBLIC_URL must be an absolute http:// or https:// URL');
  }
  return v;
}

function originOf(name: string, value: string | undefined, errors: string[]): string | null {
  const v = value?.trim();
  if (!v) return null;
  // A browser sends the origin in just this form, so anything else would never match.
  if (/^https?:\/\/[^*]+$/.test(v) && URL.canParse(v) && new URL(v).origin === v) return v;
  errors.push(`${name} must be one origin without a path, such as https://workbench.example.com`);
  return null;
}

const isLocalHost = (name: string) => ['localhost', '127.0.0.1', '[::1]'].includes(name) || name.endsWith('.localhost');

/** Single sign-on is on when OIDC_ISSUER is set. Then the other settings must be there too. */
function oidcOf(env: NodeJS.ProcessEnv, publicUrl: string | null, errors: string[]): OidcConfig | null {
  const issuer = env.OIDC_ISSUER?.trim() ?? '';
  const clientId = env.OIDC_CLIENT_ID?.trim() ?? '';
  const clientSecret = secret(env, 'OIDC_CLIENT_SECRET', errors);
  if (!issuer) {
    if (clientId || clientSecret) errors.push('OIDC_ISSUER is required with OIDC_CLIENT_ID and OIDC_CLIENT_SECRET');
    return null;
  }
  try {
    const url = new URL(issuer);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') errors.push('OIDC_ISSUER must start with https:// or http://');
    else if (url.protocol === 'http:' && !isLocalHost(url.hostname) && !bool(env.OIDC_ALLOW_HTTP, false)) {
      errors.push('OIDC_ISSUER must use https (OIDC_ALLOW_HTTP=true accepts http in a network that you trust)');
    }
  } catch {
    errors.push('OIDC_ISSUER must be an absolute https:// URL');
  }
  if (!clientId) errors.push('OIDC_CLIENT_ID is required with OIDC_ISSUER');
  if (!clientSecret) errors.push('OIDC_CLIENT_SECRET (or OIDC_CLIENT_SECRET_FILE) is required with OIDC_ISSUER');
  if (!publicUrl) errors.push('PUBLIC_URL is required with OIDC_ISSUER: people return to it from signing in');
  return { issuer, clientId, clientSecret, providerName: env.OIDC_PROVIDER_NAME?.trim() || null, redirectUri: `${publicUrl}/auth/oidc/callback`, postLogoutRedirectUri: `${publicUrl}/` };
}

export function databasePath(env: NodeJS.ProcessEnv): string {
  const path = env.DATABASE_PATH?.trim();
  if (path === ':memory:') return path;
  return resolve(path || (env.NODE_ENV === 'production' ? `/data/${APP_ID}.db` : `.local/${APP_ID}.db`));
}

/** Reads the settings. Throws with every problem listed, so the server refuses to start half-configured. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production';
  const errors: string[] = [];
  const keyText = secret(env, 'SECRET_KEY', errors);
  let secretKey: Buffer | null = null;
  if (keyText) {
    secretKey = parseSecretKey(keyText);
    if (!secretKey) errors.push('SECRET_KEY must be 32 bytes as base64 (openssl rand -base64 32) or 64 hexadecimal characters');
  }
  const adminToken = secret(env, 'ADMIN_TOKEN', errors) || null;
  if (adminToken && adminToken.length < 16) errors.push('ADMIN_TOKEN must be at least 16 characters long');
  const setupCode = secret(env, 'SETUP_CODE', errors) || null;
  if (setupCode && setupCode.length < 8) errors.push('SETUP_CODE must be at least 8 characters long');
  let endpointAllowList: AllowList = { hosts: [], cidrs: [] };
  try {
    endpointAllowList = parseAllowList(env.ENDPOINT_ALLOW_LIST ?? '');
  } catch (err) {
    errors.push(`ENDPOINT_ALLOW_LIST: ${err instanceof Error ? err.message : String(err)}`);
  }
  const publicUrl = publicUrlOf(env.PUBLIC_URL, errors);
  const oidc = oidcOf(env, publicUrl, errors);
  const config: Config = {
    host: env.HOST?.trim() || '127.0.0.1',
    port: int('PORT', env.PORT, 8080, 1, 65535, errors),
    databasePath: databasePath(env),
    clientDir: env.CLIENT_DIR === '' ? null : resolve(env.CLIENT_DIR ?? '../dist'),
    secretKey,
    adminToken,
    setupCode,
    oidc,
    localLogin: !oidc || bool(env.AUTH_LOCAL_LOGIN, true),
    trustProxy: bool(env.TRUST_PROXY, false),
    auditRetentionDays: int('AUDIT_RETENTION_DAYS', env.AUDIT_RETENTION_DAYS, 365, 1, 3650, errors),
    cookieSecure: bool(env.COOKIE_SECURE, false),
    allowedHosts: (env.ALLOWED_HOSTS ?? '')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
    publicUrl,
    summaryOrigin: originOf('SUMMARY_ORIGIN', env.SUMMARY_ORIGIN, errors),
    allowPrivateNetworks: bool(env.ALLOW_PRIVATE_NETWORKS, false),
    endpointAllowList,
    maxTimeoutMs: int('MAX_TIMEOUT_MS', env.MAX_TIMEOUT_MS, 120_000, 1_000, 600_000, errors),
    maxResponseBytes: int('MAX_RESPONSE_BYTES', env.MAX_RESPONSE_BYTES, 5 * 1024 * 1024, 1024, 50 * 1024 * 1024, errors),
    judgeEnabled: bool(env.JUDGE_ENABLED, false),
    logLevel: env.LOG_LEVEL?.trim() || (production ? 'info' : 'debug'),
  };
  if (errors.length) throw new Error(`Invalid configuration: ${errors.join('; ')}`);
  return config;
}

/** A configuration for tests and tools: in memory, no client, everything else at its default. */
export function testConfig(overrides: Partial<Config> = {}): Config {
  return { ...loadConfig({ DATABASE_PATH: ':memory:', CLIENT_DIR: '' }), ...overrides };
}

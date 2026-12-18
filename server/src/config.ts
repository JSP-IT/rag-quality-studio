// Settings from the environment. With no settings at all the app runs on 127.0.0.1, keeps its SQLite database in
// .local/ (in the Docker image: /data), stores no endpoint credentials (there is no key), refuses private and loopback
// endpoint addresses, and keeps the model-based answer evaluation off.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllowList, type AllowList } from './security/ssrf.ts';

export interface Config {
  host: string;
  port: number;
  databasePath: string;
  /** Directory with the built web client, or null to serve the API only. */
  clientDir: string | null;
  /** 32-byte key that encrypts stored endpoint and judge credentials (AES-256-GCM); null: no credentials can be stored. */
  secretKey: Buffer | null;
  /** When set, every API request needs this token (as a bearer token, or a session started with it). */
  adminToken: string | null;
  cookieSecure: boolean;
  /** Host names the app answers to (DNS rebinding protection); empty: see allowedHostsFor. */
  allowedHosts: string[];
  publicUrl: string | null;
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
  let endpointAllowList: AllowList = { hosts: [], cidrs: [] };
  try {
    endpointAllowList = parseAllowList(env.ENDPOINT_ALLOW_LIST ?? '');
  } catch (err) {
    errors.push(`ENDPOINT_ALLOW_LIST: ${err instanceof Error ? err.message : String(err)}`);
  }
  const config: Config = {
    host: env.HOST?.trim() || '127.0.0.1',
    port: int('PORT', env.PORT, 8080, 1, 65535, errors),
    databasePath:
      env.DATABASE_PATH?.trim() === ':memory:'
        ? ':memory:'
        : resolve(env.DATABASE_PATH?.trim() || (production ? `/data/${APP_ID}.db` : `.local/${APP_ID}.db`)),
    clientDir: env.CLIENT_DIR === '' ? null : resolve(env.CLIENT_DIR ?? '../dist'),
    secretKey,
    adminToken,
    cookieSecure: bool(env.COOKIE_SECURE, false),
    allowedHosts: (env.ALLOWED_HOSTS ?? '')
      .split(',')
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean),
    publicUrl: publicUrlOf(env.PUBLIC_URL, errors),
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

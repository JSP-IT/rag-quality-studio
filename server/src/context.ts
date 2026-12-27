import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type { Config } from './config.ts';
import type { Transport } from './adapters/transport.ts';
import { can } from './domain/roles.ts';
import type { Language } from './domain/types.ts';
import { HttpError, languageOf } from './http.ts';
import { SESSION_COOKIE, SESSION_HOURS, type Sessions } from './security/sessions.ts';
import type { Audit, Target } from './services/audit.ts';
import type { People } from './services/people.ts';
import type { ProgramTokens } from './services/tokens.ts';
import type { OidcClient } from './security/oidc.ts';
import type { Runner } from './services/runner.ts';
import { DEFAULT_LIMIT, MAX_LIMIT, type Page, type Store } from './services/store.ts';

/** What the routes work with. */
export interface AppContext {
  config: Config;
  store: Store;
  runner: Runner;
  transport: Transport;
  sessions: Sessions;
  people: People;
  tokens: ProgramTokens;
  audit: Audit;
  /** Single sign-on; null when it is off. */
  oidc: OidcClient | null;
  /** What makes the first administrator, besides the administrator token; null when only the token does. */
  setupCode: string | null;
  /** Does a change and writes it to the audit log: both, or neither when one of them fails. */
  record: <T>(req: FastifyRequest, action: string, work: () => T, target: (result: T) => Target) => T;
  appVersion: string;
}

/** Sends the session cookie; null removes it. */
export function attachSession(reply: FastifyReply, config: Config, token: string | null): void {
  const maxAge = token === null ? 0 : SESSION_HOURS * 3600;
  const parts = [`${SESSION_COOKIE}=${token ?? ''}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAge}`, ...(config.cookieSecure ? ['Secure'] : [])];
  reply.header('Set-Cookie', parts.join('; '));
}

export function body<T>(schema: z.ZodType<T>, value: unknown): T {
  return schema.parse(value ?? {});
}

/** What the sender may see: administrators all of it, others what `withoutKeys` leaves. */
export function seenBy<T>(req: FastifyRequest, withoutKeys: (value: T) => T): (value: T) => T {
  return req.auth && can(req.auth.role, 'admin') ? (value) => value : withoutKeys;
}

export const pageOf = <T>(page: Page<T>, map: (value: T) => T): Page<T> => ({ ...page, items: page.items.map(map) });

/** The version in an If-Match header ("3", W/"3" or 3); undefined without the header. */
export function ifMatch(req: FastifyRequest): number | undefined {
  const header = req.headers['if-match'];
  if (header === undefined) return undefined;
  const m = /^\s*(?:W\/)?"?(\d+)"?\s*$/.exec(String(header));
  if (!m) throw new HttpError(412, 'version_mismatch', 'If-Match must be the version, for example "3"');
  return Number(m[1]);
}

export function withEtag<T extends { version: number }>(reply: FastifyReply, value: T): T {
  reply.header('ETag', `"${value.version}"`);
  return value;
}

export function pageQuery(req: FastifyRequest): { limit: number; cursor: string | undefined } {
  const q = req.query as Record<string, string | undefined>;
  let limit = DEFAULT_LIMIT;
  if (q.limit !== undefined) {
    const n = Number(q.limit);
    if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) {
      throw new HttpError(400, 'validation', undefined, [{ path: 'limit', message: `A whole number from 1 to ${MAX_LIMIT}` }]);
    }
    limit = n;
  }
  return { limit, cursor: q.cursor };
}

/** The language of a report or file: ?lang=fi|en, else Accept-Language. */
export function reportLanguage(req: FastifyRequest): Language {
  const lang = (req.query as Record<string, string | undefined>).lang;
  if (lang === 'fi' || lang === 'en') return lang;
  return languageOf(req);
}

/** A file name part: letters, digits and hyphens only. */
export function slug(text: string): string {
  const s = text
    .normalize('NFKD')
    .replace(/[\u0300-\u036F]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
  return s || 'report';
}

export function attachment(reply: FastifyReply, filename: string, contentType: string): void {
  reply.header('Content-Disposition', `attachment; filename="${filename}"`);
  reply.type(contentType);
}

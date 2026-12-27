// Sessions of the web interface: a random token in an HttpOnly, SameSite=Strict cookie. The database keeps only its
// SHA-256 hash. A session belongs to a person, or to the administrator token before the first person is made. Programs
// use the administrator token as a bearer token instead.
import { createHash, randomBytes } from 'node:crypto';
import type { Db } from '../db/database.ts';
import type { Role } from '../domain/roles.ts';

export const SESSION_COOKIE = 'rqs_session';
export const SESSION_HOURS = 12;

const hash = (token: string) => createHash('sha256').update(token, 'utf8').digest('hex');

/** Who a session belongs to; null: the administrator token. */
export interface SessionPerson {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export interface Session {
  hash: string;
  person: SessionPerson | null;
  /** The ID token of a session from single sign-on, for signing out there; otherwise empty. */
  idToken: string;
}

/** Who is signed out by the provider: one of its sessions, or everywhere when it names only the person. */
export interface ProviderLogout {
  sid: string;
  subject: string;
}

export class Sessions {
  readonly #db: Db;
  readonly #now: () => Date;

  constructor(db: Db, now: () => Date = () => new Date()) {
    this.#db = db;
    this.#now = now;
  }

  /** Starts a session and returns its token, which is kept nowhere else than in the cookie. */
  create(personId: string | null, sso: { idToken: string; sid: string } | null = null): string {
    const now = this.#now();
    this.#db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now.toISOString());
    const token = randomBytes(32).toString('base64url');
    this.#db
      .prepare('INSERT INTO sessions (token_hash, person_id, created_at, expires_at, id_token, sid) VALUES (?, ?, ?, ?, ?, ?)')
      .run(hash(token), personId, now.toISOString(), new Date(now.getTime() + SESSION_HOURS * 3600_000).toISOString(), sso?.idToken ?? '', sso?.sid ?? '');
    return token;
  }

  /** The session of a token. The person is read every time, so a new level or a closed account takes effect at once. */
  find(token: string | undefined): Session | null {
    if (!token) return null;
    const row = this.#db
      .prepare(
        `SELECT s.token_hash, s.person_id, s.id_token, p.name, p.email, p.role FROM sessions s LEFT JOIN people p ON p.id = s.person_id
         WHERE s.token_hash = ? AND s.expires_at > ? AND (s.person_id IS NULL OR p.closed = 0)`,
      )
      .get(hash(token), this.#now().toISOString()) as Record<string, string | null> | undefined;
    if (!row) return null;
    const person = row.person_id ? { id: row.person_id, name: String(row.name), email: String(row.email), role: row.role as Role } : null;
    return { hash: String(row.token_hash), person, idToken: String(row.id_token) };
  }

  end(token: string | undefined): void {
    if (token) this.#db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash(token));
  }

  /** Ends the sessions of a person, except the one with the given hash. */
  endOf(personId: string, exceptHash = ''): void {
    this.#db.prepare('DELETE FROM sessions WHERE person_id = ? AND token_hash <> ?').run(personId, exceptHash);
  }

  /** Ends the sessions that came from single sign-on and match, and returns whose they were. Sessions from a password stay. */
  endFromProvider({ sid, subject }: ProviderLogout): SessionPerson[] {
    const rows = this.#db
      .prepare(
        `SELECT s.token_hash, p.id, p.name, p.email, p.role FROM sessions s JOIN people p ON p.id = s.person_id
         WHERE s.id_token <> '' AND CASE WHEN ? <> '' THEN s.sid = ? ELSE p.oidc_subject = ? END`,
      )
      .all(sid, sid, subject) as Record<string, string>[];
    for (const r of rows) this.#db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(r.token_hash!);
    return rows.map((r) => ({ id: r.id!, name: r.name!, email: r.email!, role: r.role as Role }));
  }

  /** Ends the sessions of a way to sign in that the settings no longer have. */
  endUnavailable(sso: boolean, password: boolean): void {
    if (!sso) this.#db.prepare("DELETE FROM sessions WHERE id_token <> ''").run();
    if (!password) this.#db.prepare("DELETE FROM sessions WHERE id_token = ''").run();
  }

  /** Ends the sessions that were started with the administrator token. */
  endTokenSessions(): void {
    this.#db.prepare('DELETE FROM sessions WHERE person_id IS NULL').run();
  }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (k && !(k in out)) out[k] = part.slice(i + 1).trim();
  }
  return out;
}

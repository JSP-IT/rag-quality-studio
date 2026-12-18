// Sessions of the web interface when ADMIN_TOKEN is set: signing in with the token gives a random session token in an
// HttpOnly, SameSite=Strict cookie. Only a SHA-256 hash of it is kept, in memory: restarting the server signs everyone
// out. Programs use the admin token as a bearer token instead.
import { createHash, randomBytes } from 'node:crypto';

export const SESSION_COOKIE = 'rqs_session';
export const SESSION_HOURS = 12;

const hash = (token: string) => createHash('sha256').update(token, 'utf8').digest('hex');

export class Sessions {
  readonly #sessions = new Map<string, number>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  create(): string {
    this.#prune();
    const token = randomBytes(32).toString('base64url');
    this.#sessions.set(hash(token), this.#now() + SESSION_HOURS * 3600_000);
    return token;
  }

  valid(token: string | undefined): boolean {
    if (!token) return false;
    const expires = this.#sessions.get(hash(token));
    if (expires === undefined) return false;
    if (expires <= this.#now()) {
      this.#sessions.delete(hash(token));
      return false;
    }
    return true;
  }

  end(token: string | undefined): void {
    if (token) this.#sessions.delete(hash(token));
  }

  #prune(): void {
    const now = this.#now();
    for (const [k, expires] of this.#sessions) if (expires <= now) this.#sessions.delete(k);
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

// Tokens of programs: each has a name, a level below administrator and an expiry. The token itself is shown once, when it is
// made; the database keeps only its SHA-256 hash. A token has 256 random bits, so it needs no slow hash like a password.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { Db } from '../db/database.ts';
import type { ProgramToken, TokenRole } from '../domain/types.ts';
import { notFound } from '../http.ts';
import { listNewest, type Page } from './store.ts';

/** Every token starts with this, so that scanners of secrets recognise one that has leaked. */
export const TOKEN_PREFIX = 'rqs_';
export const DEFAULT_DAYS = 90;
export const MAX_DAYS = 365;

type Row = Record<string, unknown>;

const hash = (token: string) => createHash('sha256').update(token, 'utf8').digest('hex');

export class ProgramTokens {
  readonly #db: Db;
  readonly #now: () => Date;

  constructor(db: Db, now: () => Date = () => new Date()) {
    this.#db = db;
    this.#now = now;
  }

  #token = (r: Row): ProgramToken => ({
    id: String(r.id),
    name: String(r.name),
    role: String(r.role) as TokenRole,
    createdAt: String(r.created_at),
    expiresAt: String(r.expires_at),
    expired: String(r.expires_at) <= this.#now().toISOString(),
    lastUsedAt: r.last_used_at === null ? null : String(r.last_used_at),
  });

  list(limit: number, cursor?: string): Page<ProgramToken> {
    return listNewest(this.#db, 'program_tokens', this.#token, limit, cursor);
  }

  /** The tokens that work now, the first to end first. */
  working(): ProgramToken[] {
    return (this.#db.prepare('SELECT * FROM program_tokens WHERE expires_at > ? ORDER BY expires_at, id').all(this.#now().toISOString()) as Row[]).map(this.#token);
  }

  get(id: string): ProgramToken {
    const r = this.#db.prepare('SELECT * FROM program_tokens WHERE id = ?').get(id) as Row | undefined;
    if (!r) throw notFound();
    return this.#token(r);
  }

  /** Makes a token. The returned text of it is not kept anywhere. */
  create(input: { name: string; role: TokenRole; days: number }): { program: ProgramToken; token: string } {
    const id = randomUUID();
    const token = TOKEN_PREFIX + randomBytes(32).toString('base64url');
    const now = this.#now();
    this.#db
      .prepare('INSERT INTO program_tokens (id, name, role, token_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, input.name, input.role, hash(token), now.toISOString(), new Date(now.getTime() + input.days * 86_400_000).toISOString());
    return { program: this.get(id), token };
  }

  /** The program of a token that is valid now, or null. The last use is written at most once a minute. */
  use(token: string): ProgramToken | null {
    if (!token.startsWith(TOKEN_PREFIX)) return null;
    const r = this.#db.prepare('SELECT * FROM program_tokens WHERE token_hash = ?').get(hash(token)) as Row | undefined;
    if (!r) return null;
    const program = this.#token(r);
    if (program.expired) return null;
    const now = this.#now();
    if (!program.lastUsedAt || now.getTime() - Date.parse(program.lastUsedAt) >= 60_000) {
      this.#db.prepare('UPDATE program_tokens SET last_used_at = ? WHERE id = ?').run(now.toISOString(), program.id);
    }
    return program;
  }

  /** Works no more from the next request on. What the program has done stays in the audit log. */
  revoke(id: string): void {
    if (!this.#db.prepare('DELETE FROM program_tokens WHERE id = ?').run(id).changes) throw notFound();
  }
}

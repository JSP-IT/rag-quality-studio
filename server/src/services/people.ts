// The people who may sign in, with their levels. There is no self-registration and nothing is sent by email: an
// administrator adds people and tells them their first password.
import { randomUUID } from 'node:crypto';
import { transaction, type Db } from '../db/database.ts';
import type { Person } from '../domain/types.ts';
import type { Role } from '../domain/roles.ts';
import { HttpError, notFound } from '../http.ts';
import { checkVersion, listNewest, type Page } from './store.ts';

type Row = Record<string, unknown>;

const person = (r: Row): Person => ({
  id: String(r.id),
  email: String(r.email),
  name: String(r.name),
  role: String(r.role) as Role,
  closed: r.closed === 1,
  version: Number(r.version),
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
});

export interface NewPerson {
  email: string;
  name: string;
  role: Role;
  passwordHash: string | null;
}

export class People {
  readonly #db: Db;
  readonly #now: () => Date;

  constructor(db: Db, now: () => Date = () => new Date()) {
    this.#db = db;
    this.#now = now;
  }

  /** Whether anyone has been added. From the first person on, everyone signs in. */
  any(): boolean {
    return this.#db.prepare('SELECT 1 FROM people LIMIT 1').get() !== undefined;
  }

  list(limit: number, cursor?: string): Page<Person> {
    return listNewest(this.#db, 'people', person, limit, cursor);
  }

  get(id: string): Person {
    const r = this.#db.prepare('SELECT * FROM people WHERE id = ?').get(id) as Row | undefined;
    if (!r) throw notFound();
    return person(r);
  }

  byEmail(email: string): (Person & { passwordHash: string | null }) | null {
    const r = this.#db.prepare('SELECT * FROM people WHERE lower(email) = lower(?)').get(email) as Row | undefined;
    return r ? { ...person(r), passwordHash: r.password_hash === null ? null : String(r.password_hash) } : null;
  }

  passwordHash(id: string): string | null {
    const r = this.#db.prepare('SELECT password_hash FROM people WHERE id = ?').get(id) as Row | undefined;
    return r && r.password_hash !== null ? String(r.password_hash) : null;
  }

  create(input: NewPerson): Person {
    const id = randomUUID();
    const now = this.#now().toISOString();
    this.#unique(() =>
      this.#db
        .prepare('INSERT INTO people (id, email, name, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, input.email, input.name, input.passwordHash, input.role, now, now),
    );
    return this.get(id);
  }

  update(id: string, input: { email: string; name: string; role: Role; closed: boolean }, ifMatch?: number): Person {
    return transaction(this.#db, () => {
      const before = this.get(id);
      checkVersion(before.version, ifMatch);
      if (before.role === 'admin' && !before.closed && (input.role !== 'admin' || input.closed)) this.#keepAdmin(id);
      this.#unique(() =>
        this.#db
          .prepare('UPDATE people SET email = ?, name = ?, role = ?, closed = ?, version = version + 1, updated_at = ? WHERE id = ?')
          .run(input.email, input.name, input.role, input.closed ? 1 : 0, this.#now().toISOString(), id),
      );
      return this.get(id);
    });
  }

  setPassword(id: string, passwordHash: string): void {
    this.#db.prepare('UPDATE people SET password_hash = ?, updated_at = ? WHERE id = ?').run(passwordHash, this.#now().toISOString(), id);
  }

  /** There is always someone who can manage the installation. */
  #keepAdmin(id: string): void {
    const other = this.#db.prepare("SELECT 1 FROM people WHERE role = 'admin' AND closed = 0 AND id <> ? LIMIT 1").get(id);
    if (!other) throw new HttpError(409, 'last_admin');
  }

  #unique(work: () => void): void {
    try {
      work();
    } catch (err) {
      if (err instanceof Error && /UNIQUE constraint failed/.test(err.message)) throw new HttpError(409, 'email_in_use');
      throw err;
    }
  }
}

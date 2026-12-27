// The people who may sign in, with their levels. There is no self-registration and nothing is sent by email: an
// administrator adds people and tells them their first password.
import { randomUUID } from 'node:crypto';
import { transaction, type Db } from '../db/database.ts';
import type { Person } from '../domain/types.ts';
import type { Role } from '../domain/roles.ts';
import { HttpError, notFound } from '../http.ts';
import type { Identity } from '../security/oidc.ts';
import { checkVersion, listNewest, type Page } from './store.ts';

type Row = Record<string, unknown>;

const person = (r: Row): Person => ({
  id: String(r.id),
  email: String(r.email),
  name: String(r.name),
  role: String(r.role) as Role,
  closed: r.closed === 1,
  sso: r.oidc_subject !== null,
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

/** Why a person whom the provider knows is not let in. */
export type LinkRefusal = 'no_access' | 'no_email' | 'email_conflict' | 'closed';

/** What single sign-on changed, for the audit log. */
export interface LinkChange {
  action: 'person.created' | 'person.changed';
  person: Person;
  details: Record<string, string | string[]>;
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

  /**
   * The person of a verified identity of single sign-on, brought up to date: the one with the same subject, else the one with
   * the same email address if the provider has verified it, else a new one. The provider decides the level, also of the last
   * administrator. A closed account stays closed.
   *
   * An address that is not verified never moves to an account that exists: otherwise a person could take the address of
   * someone else and wait for their level. When an account goes over to another subject, what the earlier one had for signing
   * in ends.
   */
  link(identity: Identity, changed: (change: LinkChange) => void): { person: Person } | { refused: LinkRefusal } {
    const { subject, role, email, emailVerified } = identity;
    if (!role) return { refused: 'no_access' };
    if (!subject || !/^[^@\s]+@[^@\s]+$/.test(email) || email.length > 254) return { refused: 'no_email' };
    const name = identity.name.replace(/[\u0000-\u001F\u007F]+/g, ' ').trim().slice(0, 200) || email;
    return transaction(this.#db, () => {
      const linked = this.#db.prepare('SELECT id FROM people WHERE oidc_subject = ?').get(subject) as { id: string } | undefined;
      const sameEmail = this.byEmail(email);
      if (!linked && sameEmail && !emailVerified) return { refused: 'email_conflict' };
      const now = this.#now().toISOString();
      if (!linked && !sameEmail) {
        const id = randomUUID();
        this.#db
          .prepare('INSERT INTO people (id, email, name, password_hash, role, oidc_subject, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?, ?, ?)')
          .run(id, email, name, role, subject, now, now);
        const person = this.get(id);
        changed({ action: 'person.created', person, details: { role, method: 'sso' } });
        return { person };
      }
      const before = this.get(linked?.id ?? sameEmail!.id);
      const takesOver = !linked && before.sso;
      // The old address stays when the new one is not verified, or someone else has it.
      const next = { name, role, email: !emailVerified || (sameEmail && sameEmail.id !== before.id) ? before.email : email };
      const fields: string[] = (['name', 'email'] as const).filter((k) => before[k] !== next[k]);
      if (takesOver) {
        fields.push('sso_account');
        this.#db.prepare('UPDATE people SET password_hash = NULL WHERE id = ?').run(before.id);
        this.#db.prepare('DELETE FROM sessions WHERE person_id = ?').run(before.id);
      }
      if (!before.sso || fields.length || before.role !== role) {
        this.#db
          .prepare('UPDATE people SET email = ?, name = ?, role = ?, oidc_subject = ?, version = version + 1, updated_at = ? WHERE id = ?')
          .run(next.email, name, role, subject, now, before.id);
        changed({
          action: 'person.changed',
          person: this.get(before.id),
          details: { ...(before.role !== role ? { from: before.role, to: role } : {}), ...(fields.length ? { fields } : {}), method: 'sso' },
        });
      }
      return before.closed ? { refused: 'closed' } : { person: this.get(before.id) };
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

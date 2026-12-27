// The audit log: who did what, to what and when. The application only adds entries; a trigger in the database refuses
// changes, and only entries older than AUDIT_RETENTION_DAYS are removed. Details never hold a password, a token or a
// credential, nor the text of a question or an answer.
import type { Db } from '../db/database.ts';
import type { ActorKind, AuditEntry } from '../domain/types.ts';
import { decodeCursor, encodeCursor, type Page } from './store.ts';

export interface Actor {
  kind: ActorKind;
  id: string | null;
  name: string;
  address: string;
}

export interface Target {
  id?: string | null;
  name?: string;
  details?: AuditEntry['details'];
}

export const COMMAND_LINE: Actor = { kind: 'command', id: null, name: '', address: '' };

export class Audit {
  readonly #db: Db;
  readonly #now: () => Date;

  constructor(db: Db, now: () => Date = () => new Date()) {
    this.#db = db;
    this.#now = now;
  }

  write(actor: Actor, action: string, target: Target = {}): void {
    this.#db
      .prepare('INSERT INTO audit_log (at, actor_kind, actor_id, actor_name, address, action, target_id, target_name, details) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(this.#now().toISOString(), actor.kind, actor.id, actor.name, actor.address, action, target.id ?? null, (target.name ?? '').slice(0, 200), JSON.stringify(target.details ?? {}));
  }

  /** The newest first. */
  list(limit: number, cursor?: string): Page<AuditEntry> {
    const before = decodeCursor(cursor, 1)?.[0] ?? null;
    const rows = this.#db.prepare('SELECT * FROM audit_log WHERE ? IS NULL OR id < ? ORDER BY id DESC LIMIT ?').all(before, before, limit + 1) as Record<string, unknown>[];
    const items = rows.slice(0, limit).map((r) => ({
      id: Number(r.id),
      at: String(r.at),
      actorKind: String(r.actor_kind) as ActorKind,
      actorId: r.actor_id === null ? null : String(r.actor_id),
      actorName: String(r.actor_name),
      address: String(r.address),
      action: String(r.action),
      targetId: r.target_id === null ? null : String(r.target_id),
      targetName: String(r.target_name),
      details: JSON.parse(String(r.details)) as AuditEntry['details'],
    }));
    return { items, nextCursor: rows.length > limit ? encodeCursor([items[items.length - 1]!.id]) : null };
  }

  /** Removes the entries that are older than the given number of days. */
  prune(days: number): number {
    const before = new Date(this.#now().getTime() - days * 86_400_000).toISOString();
    return Number(this.#db.prepare('DELETE FROM audit_log WHERE at < ?').run(before).changes);
  }
}

// The repository: datasets, questions, endpoints, judges, runs and their results in SQLite. Every record has a random
// UUID and an integer version that grows with each change. SQL uses bound parameters only.
import { randomUUID } from 'node:crypto';
import type { Db } from '../db/database.ts';
import { transaction } from '../db/database.ts';
import type {
  Dataset,
  Endpoint,
  EndpointSettings,
  ExpectedSource,
  Judge,
  Question,
  Run,
  RunEndpointSnapshot,
  RunResult,
  RunStatus,
  RunSummary,
} from '../domain/types.ts';
import type { DatasetInput, EndpointInput, JudgeInputBody, QuestionInput, RunInput } from '../domain/validation.ts';
import { HttpError, notFound } from '../http.ts';
import type { SecretBox } from '../security/crypto.ts';
import { AdapterError } from '../adapters/types.ts';

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;

export function encodeCursor(values: (string | number)[]): string {
  return Buffer.from(JSON.stringify(values), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string | undefined, size: number): (string | number)[] | null {
  if (cursor === undefined || cursor === '') return null;
  try {
    const v = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
    if (Array.isArray(v) && v.length === size && v.every((x) => typeof x === 'string' || typeof x === 'number')) return v;
  } catch {
    // Fall through to the error below.
  }
  throw new HttpError(400, 'validation', 'Invalid cursor', [{ path: 'cursor', message: 'Invalid cursor' }]);
}

type Row = Record<string, unknown>;
const json = <T>(v: unknown, fallback: T): T => (typeof v === 'string' ? (JSON.parse(v) as T) : fallback);
const str = (v: unknown) => (v === null || v === undefined ? null : String(v));

export function checkVersion(current: number, ifMatch: number | undefined): void {
  if (ifMatch !== undefined && ifMatch !== current) throw new HttpError(412, 'version_mismatch');
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Error && /UNIQUE constraint failed/.test(err.message);
}

function pageOf<T>(rows: Row[], limit: number, map: (r: Row) => T, cursorOf: (r: Row) => (string | number)[]): Page<T> {
  const more = rows.length > limit;
  const slice = more ? rows.slice(0, limit) : rows;
  return { items: slice.map(map), nextCursor: more ? encodeCursor(cursorOf(slice[slice.length - 1]!)) : null };
}

/** Newest first, by (created_at, id). */
export function listNewest<T>(db: Db, table: string, map: (r: Row) => T, limit: number, cursor: string | undefined, where = '', params: (string | number)[] = []): Page<T> {
  const c = decodeCursor(cursor, 2);
  const conditions: string[] = [];
  const args: (string | number)[] = [...params];
  if (where) conditions.push(where);
  if (c) {
    conditions.push('(created_at < ? OR (created_at = ? AND id < ?))');
    args.push(c[0]!, c[0]!, c[1]!);
  }
  const sql = `SELECT * FROM ${table} ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''} ORDER BY created_at DESC, id DESC LIMIT ?`;
  const rows = db.prepare(sql).all(...args, limit + 1) as Row[];
  return pageOf(rows, limit, map, (r) => [String(r.created_at), String(r.id)]);
}

export interface CreateOptions {
  id?: string;
  /** The person who makes it, for deleting own work. */
  createdBy?: string | null;
  demo?: boolean;
  createdAt?: string;
}

export class Store {
  readonly db: Db;
  readonly #box: SecretBox | null;
  readonly #now: () => Date;

  constructor(db: Db, box: SecretBox | null, now: () => Date = () => new Date()) {
    this.db = db;
    this.#box = box;
    this.#now = now;
  }

  get secretsAvailable(): boolean {
    return this.#box !== null;
  }

  now(): string {
    return this.#now().toISOString();
  }

  installationId(): string {
    return String((this.db.prepare('SELECT id FROM installation LIMIT 1').get() as Row).id);
  }

  // Datasets -------------------------------------------------------------------------------------------------------

  #dataset = (r: Row): Dataset => ({
    id: String(r.id),
    name: String(r.name),
    description: String(r.description),
    language: r.language === 'fi' ? 'fi' : 'en',
    sourceIdPattern: String(r.source_id_pattern),
    judgeAuthorised: r.judge_authorised === 1,
    judgeAuthorisedAt: str(r.judge_authorised_at),
    demo: r.demo === 1,
    createdBy: str(r.created_by),
    questionCount: Number((this.db.prepare('SELECT COUNT(*) AS n FROM questions WHERE dataset_id = ?').get(String(r.id)) as Row).n),
    version: Number(r.version),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  });

  listDatasets(limit: number, cursor?: string): Page<Dataset> {
    return listNewest(this.db, 'datasets', this.#dataset, limit, cursor);
  }

  allDatasets(): Dataset[] {
    return (this.db.prepare('SELECT * FROM datasets ORDER BY created_at, id').all() as Row[]).map(this.#dataset);
  }

  getDataset(id: string): Dataset | null {
    const r = this.db.prepare('SELECT * FROM datasets WHERE id = ?').get(id) as Row | undefined;
    return r ? this.#dataset(r) : null;
  }

  requireDataset(id: string): Dataset {
    const d = this.getDataset(id);
    if (!d) throw notFound();
    return d;
  }

  createDataset(input: DatasetInput, opts: CreateOptions = {}): Dataset {
    const id = opts.id ?? randomUUID();
    const now = opts.createdAt ?? this.now();
    this.db
      .prepare(
        `INSERT INTO datasets (id, name, description, language, source_id_pattern, judge_authorised, judge_authorised_at, demo, created_by, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(id, input.name, input.description, input.language, input.sourceIdPattern, input.judgeAuthorised ? 1 : 0, input.judgeAuthorised ? now : null, opts.demo ? 1 : 0, opts.createdBy ?? null, now, now);
    return this.requireDataset(id);
  }

  updateDataset(id: string, input: DatasetInput, ifMatch?: number): Dataset {
    return transaction(this.db, () => {
      const d = this.requireDataset(id);
      checkVersion(d.version, ifMatch);
      const now = this.now();
      const authorisedAt = input.judgeAuthorised ? (d.judgeAuthorised ? d.judgeAuthorisedAt : now) : null;
      this.db
        .prepare(
          `UPDATE datasets SET name = ?, description = ?, language = ?, source_id_pattern = ?, judge_authorised = ?, judge_authorised_at = ?,
           version = version + 1, updated_at = ? WHERE id = ?`,
        )
        .run(input.name, input.description, input.language, input.sourceIdPattern, input.judgeAuthorised ? 1 : 0, authorisedAt, now, id);
      return this.requireDataset(id);
    });
  }

  deleteDataset(id: string, ifMatch?: number): void {
    transaction(this.db, () => {
      const d = this.requireDataset(id);
      checkVersion(d.version, ifMatch);
      const active = this.db.prepare("SELECT COUNT(*) AS n FROM runs WHERE dataset_id = ? AND status IN ('queued', 'running')").get(id) as Row;
      if (Number(active.n) > 0) throw new HttpError(409, 'run_active');
      this.db.prepare('DELETE FROM datasets WHERE id = ?').run(id);
    });
  }

  /** Whether a run of the dataset was started by someone else. */
  hasRunsOfOthers(datasetId: string, personId: string): boolean {
    return this.db.prepare('SELECT 1 FROM runs WHERE dataset_id = ? AND created_by IS NOT ? LIMIT 1').get(datasetId, personId) !== undefined;
  }

  #touchDataset(id: string): void {
    this.db.prepare('UPDATE datasets SET updated_at = ? WHERE id = ?').run(this.now(), id);
  }

  // Questions ------------------------------------------------------------------------------------------------------

  #question = (r: Row): Question => ({
    id: String(r.id),
    datasetId: String(r.dataset_id),
    ref: String(r.ref),
    text: String(r.text),
    kind: r.kind === 'abstain' ? 'abstain' : 'answerable',
    expectedSources: json<ExpectedSource[]>(r.expected_sources, []),
    referenceAnswer: String(r.reference_answer),
    tags: json<string[]>(r.tags, []),
    notes: String(r.notes),
    position: Number(r.position),
    version: Number(r.version),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  });

  listQuestions(datasetId: string, limit: number, cursor?: string): Page<Question> {
    const c = decodeCursor(cursor, 2);
    const rows = (
      c
        ? this.db
            .prepare('SELECT * FROM questions WHERE dataset_id = ? AND (position > ? OR (position = ? AND id > ?)) ORDER BY position, id LIMIT ?')
            .all(datasetId, c[0]!, c[0]!, c[1]!, limit + 1)
        : this.db.prepare('SELECT * FROM questions WHERE dataset_id = ? ORDER BY position, id LIMIT ?').all(datasetId, limit + 1)
    ) as Row[];
    return pageOf(rows, limit, this.#question, (r) => [Number(r.position), String(r.id)]);
  }

  allQuestions(datasetId: string): Question[] {
    return (this.db.prepare('SELECT * FROM questions WHERE dataset_id = ? ORDER BY position, id').all(datasetId) as Row[]).map(this.#question);
  }

  getQuestion(id: string): Question | null {
    const r = this.db.prepare('SELECT * FROM questions WHERE id = ?').get(id) as Row | undefined;
    return r ? this.#question(r) : null;
  }

  requireQuestion(id: string): Question {
    const q = this.getQuestion(id);
    if (!q) throw notFound();
    return q;
  }

  createQuestion(datasetId: string, input: QuestionInput, opts: CreateOptions = {}): Question {
    return transaction(this.db, () => {
      this.requireDataset(datasetId);
      const id = opts.id ?? randomUUID();
      const now = opts.createdAt ?? this.now();
      const max = this.db.prepare('SELECT MAX(position) AS p FROM questions WHERE dataset_id = ?').get(datasetId) as Row;
      const position = max.p === null ? 1 : Number(max.p) + 1;
      try {
        this.db
          .prepare(
            `INSERT INTO questions (id, dataset_id, position, ref, text, kind, expected_sources, reference_answer, tags, notes, version, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
          )
          .run(id, datasetId, position, input.ref, input.text, input.kind, JSON.stringify(input.expectedSources), input.referenceAnswer, JSON.stringify(input.tags), input.notes, now, now);
      } catch (err) {
        if (isUniqueViolation(err)) throw new HttpError(409, 'duplicate_ref', `Reference ${input.ref} is already used`);
        throw err;
      }
      this.#touchDataset(datasetId);
      return this.requireQuestion(id);
    });
  }

  /** Adds all questions or none. */
  importQuestions(datasetId: string, inputs: QuestionInput[]): Question[] {
    return transaction(this.db, () => inputs.map((q) => this.createQuestion(datasetId, q)));
  }

  updateQuestion(id: string, input: QuestionInput, ifMatch?: number): Question {
    return transaction(this.db, () => {
      const q = this.requireQuestion(id);
      checkVersion(q.version, ifMatch);
      try {
        this.db
          .prepare(
            `UPDATE questions SET ref = ?, text = ?, kind = ?, expected_sources = ?, reference_answer = ?, tags = ?, notes = ?,
             version = version + 1, updated_at = ? WHERE id = ?`,
          )
          .run(input.ref, input.text, input.kind, JSON.stringify(input.expectedSources), input.referenceAnswer, JSON.stringify(input.tags), input.notes, this.now(), id);
      } catch (err) {
        if (isUniqueViolation(err)) throw new HttpError(409, 'duplicate_ref', `Reference ${input.ref} is already used`);
        throw err;
      }
      this.#touchDataset(q.datasetId);
      return this.requireQuestion(id);
    });
  }

  deleteQuestion(id: string, ifMatch?: number): void {
    transaction(this.db, () => {
      const q = this.requireQuestion(id);
      checkVersion(q.version, ifMatch);
      this.db.prepare('DELETE FROM questions WHERE id = ?').run(id);
      this.#touchDataset(q.datasetId);
    });
  }

  // Endpoints ------------------------------------------------------------------------------------------------------

  #endpoint = (r: Row): Endpoint => ({
    id: String(r.id),
    name: String(r.name),
    description: String(r.description),
    adapter: r.adapter === 'fixture' ? 'fixture' : 'rest',
    settings: json<EndpointSettings>(r.settings, null as never),
    hasSecret: r.secret !== null && r.secret !== undefined,
    demo: r.demo === 1,
    version: Number(r.version),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  });

  listEndpoints(limit: number, cursor?: string): Page<Endpoint> {
    return listNewest(this.db, 'endpoints', this.#endpoint, limit, cursor);
  }

  allEndpoints(): Endpoint[] {
    return (this.db.prepare('SELECT * FROM endpoints ORDER BY created_at, id').all() as Row[]).map(this.#endpoint);
  }

  getEndpoint(id: string): Endpoint | null {
    const r = this.db.prepare('SELECT * FROM endpoints WHERE id = ?').get(id) as Row | undefined;
    return r ? this.#endpoint(r) : null;
  }

  requireEndpoint(id: string): Endpoint {
    const e = this.getEndpoint(id);
    if (!e) throw notFound();
    return e;
  }

  createEndpoint(input: EndpointInput, opts: CreateOptions = {}): Endpoint {
    const id = opts.id ?? randomUUID();
    const now = opts.createdAt ?? this.now();
    this.db
      .prepare(
        `INSERT INTO endpoints (id, name, description, adapter, settings, secret, demo, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, NULL, ?, 1, ?, ?)`,
      )
      .run(id, input.name, input.description, input.adapter, JSON.stringify(input.settings), opts.demo ? 1 : 0, now, now);
    return this.requireEndpoint(id);
  }

  updateEndpoint(id: string, input: EndpointInput, ifMatch?: number): Endpoint {
    return transaction(this.db, () => {
      const e = this.requireEndpoint(id);
      checkVersion(e.version, ifMatch);
      this.db
        .prepare('UPDATE endpoints SET name = ?, description = ?, adapter = ?, settings = ?, version = version + 1, updated_at = ? WHERE id = ?')
        .run(input.name, input.description, input.adapter, JSON.stringify(input.settings), this.now(), id);
      return this.requireEndpoint(id);
    });
  }

  deleteEndpoint(id: string, ifMatch?: number): void {
    transaction(this.db, () => {
      const e = this.requireEndpoint(id);
      checkVersion(e.version, ifMatch);
      const active = this.db.prepare("SELECT COUNT(*) AS n FROM runs WHERE endpoint_id = ? AND status IN ('queued', 'running')").get(id) as Row;
      if (Number(active.n) > 0) throw new HttpError(409, 'run_active');
      this.db.prepare('DELETE FROM endpoints WHERE id = ?').run(id);
    });
  }

  #setSecret(table: 'endpoints' | 'judges', id: string, secret: string | null): void {
    if (secret !== null && !this.#box) throw new HttpError(409, 'secret_key_missing');
    const stored = secret === null ? null : this.#box!.encrypt(secret, `${table}:${id}`);
    const result = this.db.prepare(`UPDATE ${table} SET secret = ?, version = version + 1, updated_at = ? WHERE id = ?`).run(stored, this.now(), id);
    if (Number(result.changes) === 0) throw notFound();
  }

  #getSecret(table: 'endpoints' | 'judges', id: string): string | null {
    const r = this.db.prepare(`SELECT secret FROM ${table} WHERE id = ?`).get(id) as Row | undefined;
    if (!r || r.secret === null) return null;
    if (!this.#box) throw new AdapterError('secret_unavailable', 'A credential is stored but the server has no SECRET_KEY to decrypt it');
    try {
      return this.#box.decrypt(String(r.secret), `${table}:${id}`);
    } catch {
      throw new AdapterError('secret_unavailable', 'The stored credential cannot be decrypted with the current SECRET_KEY');
    }
  }

  setEndpointSecret(id: string, secret: string | null): Endpoint {
    this.#setSecret('endpoints', id, secret);
    return this.requireEndpoint(id);
  }

  endpointSecret(id: string): string | null {
    return this.#getSecret('endpoints', id);
  }

  // Judges ---------------------------------------------------------------------------------------------------------

  #judge = (r: Row): Judge => ({
    id: String(r.id),
    name: String(r.name),
    url: String(r.url),
    model: String(r.model),
    timeoutMs: Number(r.timeout_ms),
    hasSecret: r.secret !== null && r.secret !== undefined,
    version: Number(r.version),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  });

  listJudges(limit: number, cursor?: string): Page<Judge> {
    return listNewest(this.db, 'judges', this.#judge, limit, cursor);
  }

  allJudges(): Judge[] {
    return (this.db.prepare('SELECT * FROM judges ORDER BY created_at, id').all() as Row[]).map(this.#judge);
  }

  getJudge(id: string): Judge | null {
    const r = this.db.prepare('SELECT * FROM judges WHERE id = ?').get(id) as Row | undefined;
    return r ? this.#judge(r) : null;
  }

  requireJudge(id: string): Judge {
    const j = this.getJudge(id);
    if (!j) throw notFound();
    return j;
  }

  createJudge(input: JudgeInputBody, opts: CreateOptions = {}): Judge {
    const id = opts.id ?? randomUUID();
    const now = opts.createdAt ?? this.now();
    this.db
      .prepare('INSERT INTO judges (id, name, url, model, timeout_ms, secret, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, NULL, 1, ?, ?)')
      .run(id, input.name, input.url, input.model, input.timeoutMs, now, now);
    return this.requireJudge(id);
  }

  updateJudge(id: string, input: JudgeInputBody, ifMatch?: number): Judge {
    return transaction(this.db, () => {
      const j = this.requireJudge(id);
      checkVersion(j.version, ifMatch);
      this.db
        .prepare('UPDATE judges SET name = ?, url = ?, model = ?, timeout_ms = ?, version = version + 1, updated_at = ? WHERE id = ?')
        .run(input.name, input.url, input.model, input.timeoutMs, this.now(), id);
      return this.requireJudge(id);
    });
  }

  deleteJudge(id: string, ifMatch?: number): void {
    transaction(this.db, () => {
      const j = this.requireJudge(id);
      checkVersion(j.version, ifMatch);
      this.db.prepare('DELETE FROM judges WHERE id = ?').run(id);
    });
  }

  setJudgeSecret(id: string, secret: string | null): Judge {
    this.#setSecret('judges', id, secret);
    return this.requireJudge(id);
  }

  judgeSecret(id: string): string | null {
    return this.#getSecret('judges', id);
  }

  // Runs -----------------------------------------------------------------------------------------------------------

  #run = (r: Row): Run => {
    const id = String(r.id);
    const counts = this.db.prepare("SELECT COUNT(*) AS total, SUM(status <> 'pending') AS done FROM run_results WHERE run_id = ?").get(id) as Row;
    return {
      id,
      datasetId: String(r.dataset_id),
      datasetName: String(r.dataset_name),
      endpointId: str(r.endpoint_id),
      endpoint: json<RunEndpointSnapshot>(r.endpoint_snapshot, null as never),
      judgeId: str(r.judge_id),
      judgeName: str(r.judge_name),
      label: String(r.label),
      status: String(r.status) as RunStatus,
      kValues: json<number[]>(r.k_values, []),
      concurrency: Number(r.concurrency),
      progress: { done: Number(counts.done ?? 0), total: Number(counts.total ?? 0) },
      summary: json<RunSummary | null>(r.summary, null),
      error: str(r.error),
      demo: r.demo === 1,
      createdBy: str(r.created_by),
      createdAt: String(r.created_at),
      startedAt: str(r.started_at),
      finishedAt: str(r.finished_at),
    };
  };

  listRuns(limit: number, cursor?: string, datasetId?: string): Page<Run> {
    return datasetId ? listNewest(this.db, 'runs', this.#run, limit, cursor, 'dataset_id = ?', [datasetId]) : listNewest(this.db, 'runs', this.#run, limit, cursor);
  }

  allRuns(): Run[] {
    return (this.db.prepare('SELECT * FROM runs ORDER BY created_at, id').all() as Row[]).map(this.#run);
  }

  getRun(id: string): Run | null {
    const r = this.db.prepare('SELECT * FROM runs WHERE id = ?').get(id) as Row | undefined;
    return r ? this.#run(r) : null;
  }

  requireRun(id: string): Run {
    const r = this.getRun(id);
    if (!r) throw notFound();
    return r;
  }

  judgeModelOf(runId: string): string | null {
    const r = this.db.prepare('SELECT judge_model FROM runs WHERE id = ?').get(runId) as Row | undefined;
    return r ? str(r.judge_model) : null;
  }

  /** The run that the same maker has already started with this key, or null. Another content with the same key is refused. */
  runOfKey(maker: string, key: string, contentHash: string): Run | null {
    const r = this.db.prepare('SELECT content_hash, run_id FROM idempotency_keys WHERE maker = ? AND key = ?').get(maker, key) as Row | undefined;
    if (!r) return null;
    if (r.content_hash !== contentHash) throw new HttpError(409, 'idempotency_key_reused');
    return this.requireRun(String(r.run_id));
  }

  /** The key is kept as long as the run is. */
  keepKey(maker: string, key: string, contentHash: string, runId: string): void {
    this.db.prepare('INSERT INTO idempotency_keys (maker, key, content_hash, run_id) VALUES (?, ?, ?, ?)').run(maker, key, contentHash, runId);
  }

  /** Creates a queued run with one pending result per question: a snapshot of the dataset as it is now. */
  createRun(args: {
    dataset: Dataset;
    endpoint: Endpoint;
    judge: Judge | null;
    input: RunInput;
    questions: Question[];
    demo?: boolean;
    id?: string;
    createdAt?: string;
    createdBy?: string | null;
  }): Run {
    const { dataset, endpoint, judge, input, questions } = args;
    const id = args.id ?? randomUUID();
    const now = args.createdAt ?? this.now();
    const snapshot: RunEndpointSnapshot = {
      id: endpoint.id,
      name: endpoint.name,
      adapter: endpoint.adapter,
      settings: { ...endpoint.settings, fixture: null },
    };
    return transaction(this.db, () => {
      this.db
        .prepare(
          `INSERT INTO runs (id, dataset_id, dataset_name, endpoint_id, endpoint_snapshot, judge_id, judge_name, judge_model, label, status, k_values,
           concurrency, summary, error, demo, created_by, created_at, started_at, finished_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, NULL, NULL, ?, ?, ?, NULL, NULL)`,
        )
        .run(
          id,
          dataset.id,
          dataset.name,
          endpoint.id,
          JSON.stringify(snapshot),
          judge?.id ?? null,
          judge?.name ?? null,
          judge?.model ?? null,
          input.label,
          JSON.stringify(input.kValues),
          input.concurrency,
          args.demo ? 1 : 0,
          args.createdBy ?? null,
          now,
        );
      const insert = this.db.prepare(
        `INSERT INTO run_results (id, run_id, question_id, position, ref, question_text, kind, expected_sources, reference_answer, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
      );
      questions.forEach((q, i) => {
        insert.run(randomUUID(), id, q.id, i + 1, q.ref, q.text, q.kind, JSON.stringify(q.expectedSources), q.referenceAnswer);
      });
      return this.requireRun(id);
    });
  }

  #result = (r: Row): RunResult => ({
    id: String(r.id),
    runId: String(r.run_id),
    questionId: String(r.question_id),
    position: Number(r.position),
    ref: String(r.ref),
    questionText: String(r.question_text),
    kind: r.kind === 'abstain' ? 'abstain' : 'answerable',
    expectedSources: json<ExpectedSource[]>(r.expected_sources, []),
    status: String(r.status) as RunResult['status'],
    errorCode: str(r.error_code),
    errorMessage: str(r.error_message),
    latencyMs: r.latency_ms === null ? null : Number(r.latency_ms),
    retrieved: json(r.retrieved, []),
    answer: str(r.answer),
    citedIds: json(r.cited_ids, []),
    warnings: json(r.warnings, []),
    retrieval: json(r.retrieval, null),
    citations: json(r.citations, null),
    abstention: json(r.abstention, null),
    judge: json(r.judge, null),
  });

  runResults(runId: string): RunResult[] {
    return (this.db.prepare('SELECT * FROM run_results WHERE run_id = ? ORDER BY position, id').all(runId) as Row[]).map(this.#result);
  }

  referenceAnswerOf(resultId: string): string {
    const r = this.db.prepare('SELECT reference_answer FROM run_results WHERE id = ?').get(resultId) as Row | undefined;
    return r ? String(r.reference_answer) : '';
  }

  listResults(runId: string, limit: number, cursor?: string): Page<RunResult> {
    const c = decodeCursor(cursor, 2);
    const rows = (
      c
        ? this.db
            .prepare('SELECT * FROM run_results WHERE run_id = ? AND (position > ? OR (position = ? AND id > ?)) ORDER BY position, id LIMIT ?')
            .all(runId, c[0]!, c[0]!, c[1]!, limit + 1)
        : this.db.prepare('SELECT * FROM run_results WHERE run_id = ? ORDER BY position, id LIMIT ?').all(runId, limit + 1)
    ) as Row[];
    return pageOf(rows, limit, this.#result, (r) => [Number(r.position), String(r.id)]);
  }

  saveResult(r: RunResult): void {
    this.db
      .prepare(
        `UPDATE run_results SET status = ?, error_code = ?, error_message = ?, latency_ms = ?, retrieved = ?, answer = ?, cited_ids = ?, warnings = ?,
         retrieval = ?, citations = ?, abstention = ?, judge = ? WHERE id = ?`,
      )
      .run(
        r.status,
        r.errorCode,
        r.errorMessage,
        r.latencyMs,
        JSON.stringify(r.retrieved),
        r.answer,
        JSON.stringify(r.citedIds),
        JSON.stringify(r.warnings),
        r.retrieval ? JSON.stringify(r.retrieval) : null,
        r.citations ? JSON.stringify(r.citations) : null,
        r.abstention ? JSON.stringify(r.abstention) : null,
        r.judge ? JSON.stringify(r.judge) : null,
        r.id,
      );
  }

  startRun(id: string): void {
    this.db.prepare("UPDATE runs SET status = 'running', started_at = ? WHERE id = ?").run(this.now(), id);
  }

  finishRun(id: string, status: RunStatus, summary: RunSummary | null, error: string | null): void {
    this.db.prepare('UPDATE runs SET status = ?, summary = ?, error = ?, finished_at = ? WHERE id = ?').run(status, summary ? JSON.stringify(summary) : null, error, this.now(), id);
  }

  deleteRun(id: string): void {
    const run = this.requireRun(id);
    if (run.status === 'queued' || run.status === 'running') throw new HttpError(409, 'run_active');
    this.db.prepare('DELETE FROM runs WHERE id = ?').run(id);
  }

  /** Runs that were in progress when the server stopped are marked failed on start. */
  failInterruptedRuns(): number {
    const result = this.db
      .prepare("UPDATE runs SET status = 'failed', error = 'interrupted: the server stopped during the run', finished_at = ? WHERE status IN ('queued', 'running')")
      .run(this.now());
    return Number(result.changes);
  }

  // Demo data ------------------------------------------------------------------------------------------------------

  deleteDemo(): { datasets: number; endpoints: number } {
    return transaction(this.db, () => {
      const active = this.db.prepare("SELECT COUNT(*) AS n FROM runs WHERE demo = 1 AND status IN ('queued', 'running')").get() as Row;
      if (Number(active.n) > 0) throw new HttpError(409, 'run_active');
      this.db.prepare('DELETE FROM runs WHERE demo = 1').run();
      const datasets = Number(this.db.prepare('DELETE FROM datasets WHERE demo = 1').run().changes);
      const endpoints = Number(this.db.prepare('DELETE FROM endpoints WHERE demo = 1').run().changes);
      return { datasets, endpoints };
    });
  }

  hasDemo(): boolean {
    return Number((this.db.prepare('SELECT COUNT(*) AS n FROM datasets WHERE demo = 1').get() as Row).n) > 0;
  }

  isEmpty(): boolean {
    for (const t of ['datasets', 'endpoints', 'judges', 'runs']) {
      if (Number((this.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as Row).n) > 0) return false;
    }
    return true;
  }
}

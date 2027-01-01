// Import and export: a dataset as a JSON document or as CSV, and the whole installation as one JSON document with the
// versioned envelope of the JSP-IT interoperability standard (format + formatVersion). See docs/export-formats.md.
import { z } from 'zod';
import { APP_ID } from '../config.ts';
import { transaction } from '../db/database.ts';
import type { Dataset, Language, Question, RunResult } from '../domain/types.ts';
import { criteriaInput, datasetInput, endpointInput, judgeInput, questionInput, RESOURCE_ID, type QuestionInput } from '../domain/validation.ts';
import { HttpError } from '../http.ts';
import { parseCsv, toCsv } from './csv.ts';
import type { Store } from './store.ts';

export const DATASET_FORMAT = 'rag-quality-studio-dataset';
export const EXPORT_FORMAT = 'rag-quality-studio-export';
export const FORMAT_VERSION = 1;

const questionDoc = (q: Question) => ({
  id: q.id,
  ref: q.ref,
  text: q.text,
  kind: q.kind,
  expectedSources: q.expectedSources,
  referenceAnswer: q.referenceAnswer,
  tags: q.tags,
  notes: q.notes,
  critical: q.critical,
});

export function datasetDocument(store: Store, dataset: Dataset, appVersion: string) {
  return {
    format: DATASET_FORMAT,
    formatVersion: FORMAT_VERSION,
    app: APP_ID,
    appVersion,
    exportedAt: store.now(),
    dataset: {
      id: dataset.id,
      name: dataset.name,
      description: dataset.description,
      language: dataset.language,
      sourceIdPattern: dataset.sourceIdPattern,
    },
    questions: store.allQuestions(dataset.id).map(questionDoc),
  };
}

function checkEnvelope(body: unknown, format: string): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'unsupported_format', 'Expected a JSON object');
  const doc = body as Record<string, unknown>;
  if (doc.format !== format) throw new HttpError(400, 'unsupported_format', `Expected format ${format}`);
  const version = doc.formatVersion;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) throw new HttpError(400, 'unsupported_format', 'formatVersion must be a positive integer');
  if (version > FORMAT_VERSION) throw new HttpError(400, 'unsupported_format', `formatVersion ${version} is newer than this version reads (${FORMAT_VERSION})`);
  return doc;
}

function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown, path: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new HttpError(
      400,
      'validation',
      undefined,
      result.error.issues.map((i) => ({ path: [path, ...i.path.map(String)].filter(Boolean).join('.'), message: i.message })),
    );
  }
  return result.data;
}

/**
 * Imports a dataset document as a new dataset with new ids. The authorisation to send the dataset to a model is never
 * imported: it is given again in this installation.
 */
export function importDatasetDocument(store: Store, body: unknown, createdBy: string | null = null): Dataset {
  const doc = checkEnvelope(body, DATASET_FORMAT);
  const dataset = parseOrThrow(datasetInput, { ...(doc.dataset as object), judgeAuthorised: false }, 'dataset');
  if (!Array.isArray(doc.questions)) throw new HttpError(400, 'validation', undefined, [{ path: 'questions', message: 'Expected a list' }]);
  if (doc.questions.length > 5000) throw new HttpError(400, 'validation', undefined, [{ path: 'questions', message: 'At most 5000 questions' }]);
  const questions = doc.questions.map((q, i) => parseOrThrow(questionInput, q, `questions.${i}`));
  return transaction(store.db, () => {
    const created = store.createDataset(dataset, { createdBy });
    store.importQuestions(created.id, questions);
    return store.requireDataset(created.id);
  });
}

// CSV ----------------------------------------------------------------------------------------------------------------

const CSV_COLUMNS = {
  ref: { en: 'ref', fi: 'viite' },
  question: { en: 'question', fi: 'kysymys' },
  kind: { en: 'kind', fi: 'tyyppi' },
  expected: { en: 'expected_sources', fi: 'odotetut_lähteet' },
  grades: { en: 'grades', fi: 'arvosanat' },
  reference: { en: 'reference_answer', fi: 'viitevastaus' },
  tags: { en: 'tags', fi: 'avainsanat' },
  notes: { en: 'notes', fi: 'muistiinpanot' },
  critical: { en: 'critical', fi: 'kriittinen' },
} as const;
type CsvColumn = keyof typeof CSV_COLUMNS;

const KIND_WORDS: Record<string, 'answerable' | 'abstain'> = {
  answerable: 'answerable',
  abstain: 'abstain',
  vastattava: 'answerable',
  kieltäytyminen: 'abstain',
};
const kindWord = (kind: 'answerable' | 'abstain', language: Language) => (language === 'fi' ? (kind === 'abstain' ? 'kieltäytyminen' : 'vastattava') : kind);

const YES = { en: 'yes', fi: 'kyllä' } as const;
/** An empty cell is a question that is not critical. Undefined: a word that is not known. */
const yesNoWord = (text: string): boolean | undefined => ({ '': false, no: false, ei: false, false: false, yes: true, kyllä: true, true: true })[text.toLowerCase()];

export function questionsCsv(store: Store, datasetId: string, language: Language): string {
  const columns = Object.keys(CSV_COLUMNS) as CsvColumn[];
  const rows: (string | number | null)[][] = [columns.map((c) => CSV_COLUMNS[c][language])];
  for (const q of store.allQuestions(datasetId)) {
    rows.push([
      q.ref,
      q.text,
      kindWord(q.kind, language),
      q.expectedSources.map((e) => e.id).join('|'),
      q.expectedSources.map((e) => String(e.grade)).join('|'),
      q.referenceAnswer,
      q.tags.join('|'),
      q.notes,
      q.critical ? YES[language] : '',
    ]);
  }
  return toCsv(rows, language);
}

/** Reads questions from CSV (English or Finnish headings). Every row is checked before anything is added. */
export function questionsFromCsv(text: string): QuestionInput[] {
  let rows: string[][];
  try {
    rows = parseCsv(text);
  } catch (err) {
    throw new HttpError(400, 'invalid_csv', err instanceof Error ? err.message : undefined);
  }
  const header = rows[0];
  if (!header) throw new HttpError(400, 'invalid_csv', 'The file is empty');
  const index = new Map<CsvColumn, number>();
  header.forEach((h, i) => {
    const name = h.trim().toLowerCase();
    for (const [key, names] of Object.entries(CSV_COLUMNS)) if (name === names.en || name === names.fi) index.set(key as CsvColumn, i);
  });
  if (!index.has('question')) throw new HttpError(400, 'invalid_csv', 'The file has no question column');
  const cell = (row: string[], c: CsvColumn) => (index.has(c) ? (row[index.get(c)!] ?? '').trim() : '');
  const split = (v: string) => v.split('|').map((x) => x.trim()).filter(Boolean);
  const issues: { path: string; message: string }[] = [];
  const out: QuestionInput[] = [];
  rows.slice(1).forEach((row, i) => {
    const line = i + 2;
    const ids = split(cell(row, 'expected'));
    const grades = split(cell(row, 'grades')).map(Number);
    const kindText = cell(row, 'kind').toLowerCase();
    const kind = kindText ? KIND_WORDS[kindText] : ids.length ? 'answerable' : 'abstain';
    if (!kind) {
      issues.push({ path: `line ${line}`, message: `Unknown kind ${kindText}` });
      return;
    }
    const critical = yesNoWord(cell(row, 'critical'));
    if (critical === undefined) {
      issues.push({ path: `line ${line}`, message: `Unknown value of critical: ${cell(row, 'critical').slice(0, 50)}` });
      return;
    }
    const result = questionInput.safeParse({
      ref: cell(row, 'ref'),
      text: cell(row, 'question'),
      kind,
      expectedSources: ids.map((id, j) => ({ id, grade: grades[j] ?? 1 })),
      referenceAnswer: cell(row, 'reference'),
      tags: split(cell(row, 'tags')),
      notes: cell(row, 'notes'),
      critical,
    });
    if (result.success) out.push(result.data);
    else for (const issue of result.error.issues) issues.push({ path: `line ${line}${issue.path.length ? `.${issue.path.join('.')}` : ''}`, message: issue.message });
  });
  if (issues.length) throw new HttpError(400, 'validation', undefined, issues.slice(0, 50));
  return out;
}

// The whole installation -------------------------------------------------------------------------------------------

/** Everything except example data and credentials (stored credentials are never exported). */
export function exportInstallation(store: Store, appVersion: string) {
  const datasets = store.allDatasets().filter((d) => !d.demo);
  const endpoints = store.allEndpoints().filter((e) => !e.demo);
  const judges = store.allJudges();
  const [datasetIds, endpointIds] = [new Set(datasets.map((d) => d.id)), new Set(endpoints.map((e) => e.id))];
  // Also without the runs that people have made of the demo dataset, which could not be imported without it.
  const runs = store.allRuns().filter((r) => !r.demo && datasetIds.has(r.datasetId));
  const ofExported = (x: { datasetId: string; endpointId: string }) => datasetIds.has(x.datasetId) && endpointIds.has(x.endpointId);
  const data = {
    datasets: datasets.map((d) => ({
      id: d.id,
      name: d.name,
      description: d.description,
      language: d.language,
      sourceIdPattern: d.sourceIdPattern,
      judgeAuthorised: d.judgeAuthorised,
      judgeAuthorisedAt: d.judgeAuthorisedAt,
      version: d.version,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
      questions: store.allQuestions(d.id).map((q) => ({ ...questionDoc(q), position: q.position, version: q.version, createdAt: q.createdAt, updatedAt: q.updatedAt })),
    })),
    endpoints: endpoints.map((e) => ({
      id: e.id,
      name: e.name,
      description: e.description,
      adapter: e.adapter,
      settings: e.settings,
      version: e.version,
      createdAt: e.createdAt,
      updatedAt: e.updatedAt,
    })),
    judges: judges.map((j) => ({ id: j.id, name: j.name, url: j.url, model: j.model, timeoutMs: j.timeoutMs, version: j.version, createdAt: j.createdAt, updatedAt: j.updatedAt })),
    runs: runs.map((r) => ({
      id: r.id,
      datasetId: r.datasetId,
      datasetName: r.datasetName,
      datasetVersion: r.datasetVersion,
      datasetUpdatedAt: r.datasetUpdatedAt,
      endpointId: r.endpointId && endpointIds.has(r.endpointId) ? r.endpointId : null,
      endpointVersion: r.endpointVersion,
      endpoint: r.endpoint,
      judgeId: r.judgeId,
      judgeName: r.judgeName,
      judgeModel: store.judgeModelOf(r.id),
      label: r.label,
      status: r.status,
      kValues: r.kValues,
      concurrency: r.concurrency,
      summary: r.summary,
      verdict: r.verdict,
      acceptance: r.acceptance,
      error: r.error,
      createdAt: r.createdAt,
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
      results: store.runResults(r.id).map((x) => ({ ...withoutRunId(x), referenceAnswer: store.referenceAnswerOf(x.id) })),
    })),
    criteria: store.allCriteria().filter(ofExported),
    baselines: store.allBaselines().filter(ofExported).map(({ current: _current, ...b }) => b),
  };
  return {
    format: EXPORT_FORMAT,
    formatVersion: FORMAT_VERSION,
    app: APP_ID,
    appVersion,
    exportedAt: store.now(),
    users: [],
    data,
    counts: {
      datasets: data.datasets.length,
      questions: data.datasets.reduce((n, d) => n + d.questions.length, 0),
      endpoints: data.endpoints.length,
      judges: data.judges.length,
      runs: data.runs.length,
      results: data.runs.reduce((n, r) => n + r.results.length, 0),
      criteria: data.criteria.length,
      baselines: data.baselines.length,
    },
  };
}

function withoutRunId(r: RunResult): Omit<RunResult, 'runId'> {
  const { runId: _runId, ...rest } = r;
  return rest;
}

const id = z.string().regex(RESOURCE_ID);
const time = z.string().max(40);
const meta = { id, version: z.number().int().min(1), createdAt: time, updatedAt: time };

const version = z.number().int().min(1).nullable();
const decider = z.object({ id: z.string().max(80).nullable(), name: z.string().max(200) });
const figure = z.number().nullable();
const verdictCheck = z.object({
  criterion: z.enum(['minimum', 'maximum', 'max_decrease', 'max_increase', 'max_regressed', 'critical_questions']),
  metric: z.string().max(100).nullable(),
  result: z.enum(['met', 'not_met', 'not_checked']),
  limit: z.number(),
  value: figure,
  runValue: figure,
  baselineValue: figure,
  questionIds: z.array(id).max(100),
});
const verdict = z.object({
  status: z.enum(['passed', 'failed', 'not_judged']),
  reason: z.enum(['no_criteria', 'no_baseline', 'is_baseline', 'not_measured', 'run_not_completed']).nullable(),
  reasons: z.array(verdictCheck).max(50),
  met: z.array(verdictCheck).max(50),
  judgedAt: time.nullable(),
  criteria: criteriaInput.nullable(),
  criteriaVersion: version,
  baseline: z.object({ id, runId: id, runLabel: z.string().max(200), approvedAt: time }).nullable(),
  datasetVersion: version,
  datasetUpdatedAt: time.nullable(),
  endpointVersion: version,
  appVersion: z.string().max(50).nullable(),
});

// What has a default here is not in exports of 0.2.1 and earlier.
const importSchema = z.object({
  datasets: z
    .array(
      z.object({
        ...meta,
        name: z.string(),
        description: z.string(),
        language: z.enum(['en', 'fi']),
        sourceIdPattern: z.string(),
        judgeAuthorised: z.boolean(),
        judgeAuthorisedAt: time.nullable(),
        questions: z.array(z.object({ ...meta, position: z.number().int(), ref: z.string(), text: z.string(), kind: z.string() }).passthrough()).max(5000),
      }),
    )
    .max(1000),
  endpoints: z.array(z.object({ ...meta, name: z.string(), description: z.string(), adapter: z.string(), settings: z.unknown() })).max(1000),
  judges: z.array(z.object({ ...meta, name: z.string(), url: z.string(), model: z.string(), timeoutMs: z.number().int() })).max(100),
  runs: z
    .array(
      z.object({
        id,
        datasetId: id,
        datasetName: z.string().max(200),
        datasetVersion: version.default(null),
        datasetUpdatedAt: time.nullable().default(null),
        endpointId: id.nullable(),
        endpointVersion: version.default(null),
        endpoint: z.object({ id, name: z.string().max(200), adapter: z.enum(['rest', 'fixture']), settings: z.record(z.string(), z.unknown()) }),
        judgeId: id.nullable(),
        judgeName: z.string().max(200).nullable(),
        judgeModel: z.string().max(200).nullable(),
        label: z.string().max(200),
        status: z.enum(['completed', 'failed', 'cancelled']),
        kValues: z.array(z.number().int().min(1).max(100)).min(1).max(10),
        concurrency: z.number().int().min(1).max(8),
        summary: z.record(z.string(), z.unknown()).nullable(),
        verdict: verdict.nullable().default(null),
        acceptance: z.object({ comment: z.string().min(1).max(2000), acceptedBy: decider, acceptedAt: time }).nullable().default(null),
        error: z.string().max(1000).nullable(),
        createdAt: time,
        startedAt: time.nullable(),
        finishedAt: time.nullable(),
        results: z
          .array(
            z.object({
              id,
              questionId: id,
              position: z.number().int(),
              ref: z.string().max(80),
              questionText: z.string().max(4000),
              kind: z.enum(['answerable', 'abstain']),
              critical: z.boolean().default(false),
              expectedSources: z.array(z.object({ id: z.string().max(500), grade: z.number().int().min(1).max(3) })).max(100),
              referenceAnswer: z.string().max(10_000),
              status: z.enum(['pending', 'ok', 'error']),
              errorCode: z.string().max(100).nullable(),
              errorMessage: z.string().max(1000).nullable(),
              latencyMs: z.number().int().min(0).nullable(),
              retrieved: z.array(z.object({ id: z.string().max(500), rank: z.number(), score: z.number().nullable() })).max(1000),
              answer: z.string().max(20_000).nullable(),
              citedIds: z.array(z.string().max(500)).max(500),
              warnings: z.array(z.string().max(500)).max(50),
              retrieval: z.record(z.string(), z.unknown()).nullable(),
              citations: z.record(z.string(), z.unknown()).nullable(),
              abstention: z.record(z.string(), z.unknown()).nullable(),
              judge: z.record(z.string(), z.unknown()).nullable(),
            }),
          )
          .max(5000),
      }),
    )
    .max(10_000),
  criteria: z.array(z.object({ datasetId: id, endpointId: id, criteria: criteriaInput, version: z.number().int().min(1), updatedAt: time })).max(10_000).default([]),
  baselines: z
    .array(
      z.object({
        id,
        datasetId: id,
        endpointId: id,
        runId: id.nullable(),
        runLabel: z.string().max(200),
        runCreatedAt: time,
        comment: z.string().min(1).max(2000),
        approvedBy: decider,
        approvedAt: time,
        endedAt: time.nullable(),
        endedBy: decider.nullable(),
      }),
    )
    .max(10_000)
    .default([]),
});

/** Imports an installation export into an empty installation, all or nothing, keeping ids, versions and times. */
export function importInstallation(store: Store, body: unknown): Record<string, number> {
  const doc = checkEnvelope(body, EXPORT_FORMAT);
  const data = parseOrThrow(importSchema, doc.data, 'data');
  // Every record is checked with the same rules as the API before anything is written.
  data.datasets.forEach((d, i) => {
    parseOrThrow(datasetInput, d, `data.datasets.${i}`);
    d.questions.forEach((q, j) => parseOrThrow(questionInput, q, `data.datasets.${i}.questions.${j}`));
  });
  const endpoints = data.endpoints.map((e, i) => ({ meta: e, input: parseOrThrow(endpointInput, e, `data.endpoints.${i}`) }));
  data.judges.forEach((j, i) => parseOrThrow(judgeInput, j, `data.judges.${i}`));
  const datasetIds = new Set(data.datasets.map((d) => d.id));
  const endpointIds = new Set(data.endpoints.map((e) => e.id));
  const judgeIds = new Set(data.judges.map((j) => j.id));
  data.runs.forEach((r, i) => {
    if (!datasetIds.has(r.datasetId)) throw new HttpError(400, 'validation', undefined, [{ path: `data.runs.${i}.datasetId`, message: 'Unknown dataset' }]);
    if (r.endpointId && !endpointIds.has(r.endpointId)) throw new HttpError(400, 'validation', undefined, [{ path: `data.runs.${i}.endpointId`, message: 'Unknown endpoint' }]);
    if (r.judgeId && !judgeIds.has(r.judgeId)) throw new HttpError(400, 'validation', undefined, [{ path: `data.runs.${i}.judgeId`, message: 'Unknown judge' }]);
  });
  const runs = new Map(data.runs.map((r) => [r.id, r]));
  for (const list of ['criteria', 'baselines'] as const) {
    data[list].forEach((x, i) => {
      if (!datasetIds.has(x.datasetId)) throw new HttpError(400, 'validation', undefined, [{ path: `data.${list}.${i}.datasetId`, message: 'Unknown dataset' }]);
      if (!endpointIds.has(x.endpointId)) throw new HttpError(400, 'validation', undefined, [{ path: `data.${list}.${i}.endpointId`, message: 'Unknown endpoint' }]);
    });
  }
  data.baselines.forEach((b, i) => {
    const run = b.runId ? runs.get(b.runId) : undefined;
    // Only an approval that has ended can be without its run.
    const right = run ? run.datasetId === b.datasetId && run.endpointId === b.endpointId && run.status === 'completed' : !b.runId && b.endedAt !== null;
    if (!right) throw new HttpError(400, 'validation', undefined, [{ path: `data.baselines.${i}.runId`, message: 'Not a completed run of this dataset and endpoint' }]);
  });

  return transaction(store.db, () => {
    if (!store.isEmpty()) throw new HttpError(409, 'not_empty');
    const db = store.db;
    try {
      for (const d of data.datasets) {
        db.prepare(
          `INSERT INTO datasets (id, name, description, language, source_id_pattern, judge_authorised, judge_authorised_at, demo, version, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
        ).run(d.id, d.name, d.description, d.language, d.sourceIdPattern, d.judgeAuthorised ? 1 : 0, d.judgeAuthorisedAt, d.version, d.createdAt, d.updatedAt);
        for (const raw of d.questions) {
          const q = questionInput.parse(raw);
          db.prepare(
            `INSERT INTO questions (id, dataset_id, position, ref, text, kind, expected_sources, reference_answer, tags, notes, critical, version, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(raw.id, d.id, raw.position, q.ref, q.text, q.kind, JSON.stringify(q.expectedSources), q.referenceAnswer, JSON.stringify(q.tags), q.notes, q.critical ? 1 : 0, raw.version, raw.createdAt, raw.updatedAt);
        }
      }
      for (const { meta: e, input } of endpoints) {
        db.prepare(
          `INSERT INTO endpoints (id, name, description, adapter, settings, secret, demo, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, NULL, 0, ?, ?, ?)`,
        ).run(e.id, input.name, input.description, input.adapter, JSON.stringify(input.settings), e.version, e.createdAt, e.updatedAt);
      }
      for (const j of data.judges) {
        db.prepare('INSERT INTO judges (id, name, url, model, timeout_ms, secret, version, created_at, updated_at) VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)').run(
          j.id,
          j.name,
          j.url,
          j.model,
          j.timeoutMs,
          j.version,
          j.createdAt,
          j.updatedAt,
        );
      }
      for (const r of data.runs) {
        db.prepare(
          `INSERT INTO runs (id, dataset_id, dataset_name, dataset_version, dataset_updated_at, endpoint_id, endpoint_version, endpoint_snapshot, judge_id, judge_name,
           judge_model, label, status, k_values, concurrency, summary, verdict, acceptance, error, demo, created_at, started_at, finished_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
        ).run(
          r.id,
          r.datasetId,
          r.datasetName,
          r.datasetVersion,
          r.datasetUpdatedAt,
          r.endpointId,
          r.endpointVersion,
          JSON.stringify(r.endpoint),
          r.judgeId,
          r.judgeName,
          r.judgeModel,
          r.label,
          r.status,
          JSON.stringify(r.kValues),
          r.concurrency,
          r.summary ? JSON.stringify(r.summary) : null,
          // A verdict that was never given is not kept either.
          r.verdict?.judgedAt ? JSON.stringify(r.verdict) : null,
          r.acceptance ? JSON.stringify(r.acceptance) : null,
          r.error,
          r.createdAt,
          r.startedAt,
          r.finishedAt,
        );
        for (const x of r.results) {
          db.prepare(
            `INSERT INTO run_results (id, run_id, question_id, position, ref, question_text, kind, critical, expected_sources, reference_answer, status, error_code, error_message,
             latency_ms, retrieved, answer, cited_ids, warnings, retrieval, citations, abstention, judge) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          ).run(
            x.id,
            r.id,
            x.questionId,
            x.position,
            x.ref,
            x.questionText,
            x.kind,
            x.critical ? 1 : 0,
            JSON.stringify(x.expectedSources),
            x.referenceAnswer,
            x.status,
            x.errorCode,
            x.errorMessage,
            x.latencyMs,
            JSON.stringify(x.retrieved),
            x.answer,
            JSON.stringify(x.citedIds),
            JSON.stringify(x.warnings),
            x.retrieval ? JSON.stringify(x.retrieval) : null,
            x.citations ? JSON.stringify(x.citations) : null,
            x.abstention ? JSON.stringify(x.abstention) : null,
            x.judge ? JSON.stringify(x.judge) : null,
          );
        }
      }
      for (const c of data.criteria) {
        db.prepare('INSERT INTO criteria (dataset_id, endpoint_id, criteria, version, updated_at) VALUES (?, ?, ?, ?, ?)').run(c.datasetId, c.endpointId, JSON.stringify(c.criteria), c.version, c.updatedAt);
      }
      for (const b of data.baselines) {
        db.prepare(
          `INSERT INTO baselines (id, dataset_id, endpoint_id, run_id, run_label, run_created_at, comment, approved_by, approved_by_name, created_at, ended_at, ended_by, ended_by_name)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          b.id,
          b.datasetId,
          b.endpointId,
          b.runId,
          b.runLabel,
          b.runCreatedAt,
          b.comment,
          b.approvedBy.id,
          b.approvedBy.name,
          b.approvedAt,
          b.endedAt,
          b.endedBy?.id ?? null,
          b.endedBy?.name ?? '',
        );
      }
    } catch (err) {
      if (err instanceof Error && /constraint failed/.test(err.message)) throw new HttpError(400, 'validation', 'Duplicate or inconsistent ids in the document');
      throw err;
    }
    return {
      datasets: data.datasets.length,
      questions: data.datasets.reduce((n, d) => n + d.questions.length, 0),
      endpoints: data.endpoints.length,
      judges: data.judges.length,
      runs: data.runs.length,
      criteria: data.criteria.length,
      baselines: data.baselines.length,
    };
  });
}

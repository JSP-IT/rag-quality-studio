// Acceptance criteria, approved baselines, verdicts and their acceptance through the API.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { APP_VERSION, testConfig } from '../src/config.ts';
import { openDatabase } from '../src/db/database.ts';
import { MIGRATIONS } from '../src/db/migrations.ts';
import type { AuditEntry, Baseline, Comparison, Run } from '../src/domain/types.ts';
import { call, fixtureEndpoint, makeApp, QUESTION, signedIn } from './helpers.ts';

type World = Awaited<ReturnType<typeof makeApp>>;
type Send = (method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown, headers?: Record<string, string>) => ReturnType<typeof call>;

const RIGHT = { retrieved: [{ id: 'travel#approval' }, { id: 'travel#overview' }], answer: 'Fourteen days.', citations: [{ id: 'travel#approval' }] };
const WRONG = { retrieved: [{ id: 'other' }], answer: 'No idea.', citations: [{ id: 'other' }] };
const OTHER = { ref: 'q-2', text: 'The salary of the director?', kind: 'abstain', critical: true };

/** A dataset with two questions, the second of them critical, and an endpoint whose answers can be changed. */
async function setUp(w: World, send: Send = (...args) => call(w.app, ...args)) {
  const dataset = (await send('POST', '/api/v1/datasets', { name: 'Handbook' })).json();
  for (const q of [QUESTION, OTHER]) expect((await send('POST', `/api/v1/datasets/${dataset.id}/questions`, q)).statusCode).toBe(201);
  const settings = (first: object, abstained: boolean) => fixtureEndpoint([{ ref: 'q-1', response: first }, { ref: 'q-2', response: { retrieved: [], answer: 'A lot.', citations: [], abstained } }], 'Search');
  const endpoint = w.ctx.store.createEndpoint((await import('../src/domain/validation.ts')).endpointInput.parse(settings(RIGHT, true)));
  const answers = async (first: object, abstained: boolean) => {
    w.ctx.store.updateEndpoint(endpoint.id, (await import('../src/domain/validation.ts')).endpointInput.parse(settings(first, abstained)));
  };
  const run = async (label = ''): Promise<Run> => {
    const started = await send('POST', '/api/v1/runs', { datasetId: dataset.id, endpointId: endpoint.id, label });
    expect(started.statusCode, started.body).toBe(202);
    await w.ctx.runner.wait(started.json().id);
    return (await send('GET', `/api/v1/runs/${started.json().id}`)).json();
  };
  const pair = `datasetId=${dataset.id}&endpointId=${endpoint.id}`;
  return { dataset: dataset.id as string, endpoint: endpoint.id, answers, run, criteria: `/api/v1/datasets/${dataset.id}/criteria/${endpoint.id}`, baselines: `/api/v1/baselines?${pair}` };
}

describe('approved baselines', () => {
  it('are approved by a person, one at a time, and the earlier ones stay as history', async () => {
    const w = await makeApp();
    const [onni, viewer] = [signedIn(w.app, w.ctx, 'operator', 'Onni'), signedIn(w.app, w.ctx, 'viewer')];
    const s = await setUp(w, onni.call);
    const [first, second] = [await s.run('First'), await s.run('Second')];
    expect((await viewer.call('GET', s.baselines)).json()).toEqual({ items: [], nextCursor: null });
    expect((await viewer.call('POST', '/api/v1/baselines', { runId: first.id, comment: 'x' })).statusCode).toBe(403);
    expect((await onni.call('POST', '/api/v1/baselines', { runId: first.id, comment: ' ' })).statusCode).toBe(400);
    expect((await onni.call('POST', '/api/v1/baselines', { runId: 'missing', comment: 'x' })).json().issues[0].path).toBe('runId');
    // A program does not decide what is good enough.
    const token = w.ctx.tokens.create({ name: 'Nightly', role: 'operator', days: 1 }).token;
    const program: Send = (m, u, p) => call(w.app, m, u, p, { authorization: `Bearer ${token}` });
    expect((await program('POST', '/api/v1/baselines', { runId: first.id, comment: 'x' })).json().error).toBe('people_only');

    const made = await onni.call('POST', '/api/v1/baselines', { runId: first.id, comment: 'Checked.' });
    expect(made.statusCode, made.body).toBe(201);
    const a: Baseline = made.json();
    expect(a).toMatchObject({ runId: first.id, runLabel: 'First', comment: 'Checked.', approvedBy: { id: onni.person.id, name: 'Onni' }, current: true, endedAt: null, endedBy: null });
    expect((await program('GET', s.baselines)).json().items).toEqual([a]);
    expect((await viewer.call('GET', `/api/v1/runs/${first.id}`)).json().approvedBaseline).toBe(true);
    expect((await onni.call('POST', '/api/v1/baselines', { runId: first.id, comment: 'Again' })).json().error).toBe('already_baseline');

    const b: Baseline = (await onni.call('POST', '/api/v1/baselines', { runId: second.id, comment: 'Better.' })).json();
    expect((await viewer.call('GET', s.baselines)).json().items.map((x: Baseline) => x.id)).toEqual([b.id]);
    const history: Baseline[] = (await viewer.call('GET', `${s.baselines}&history=true`)).json().items;
    expect(history).toHaveLength(2);
    expect(history.find((x) => x.id === a.id)).toMatchObject({ current: false, endedBy: { name: 'Onni' }, runId: first.id });

    expect((await onni.call('DELETE', `/api/v1/baselines/${a.id}`)).json().error).toBe('approval_ended');
    expect((await onni.call('DELETE', `/api/v1/baselines/${b.id}`)).statusCode).toBe(204);
    expect((await viewer.call('GET', s.baselines)).json().items).toEqual([]);
    expect(w.ctx.audit.list(3).items.map((e: AuditEntry) => [e.action, e.targetName, e.details])).toEqual([
      ['baseline.removed', 'Second', { dataset: 'Handbook', endpoint: 'Search' }],
      ['baseline.approved', 'Second', { dataset: 'Handbook', endpoint: 'Search' }],
      ['baseline.approved', 'First', { dataset: 'Handbook', endpoint: 'Search' }],
    ]);
  });

  it('are not lost by deleting the run, the dataset or the endpoint', async () => {
    const w = await makeApp();
    const s = await setUp(w);
    const run = await s.run('Kept');
    const id = (await call(w.app, 'POST', '/api/v1/baselines', { runId: run.id, comment: 'Good.' })).json().id;
    for (const url of [`/api/v1/runs/${run.id}`, `/api/v1/datasets/${s.dataset}`, `/api/v1/endpoints/${s.endpoint}`]) {
      const refused = await call(w.app, 'DELETE', url, undefined, { 'accept-language': 'fi' });
      expect([refused.statusCode, refused.json().error]).toEqual([409, 'baseline_in_use']);
      expect(refused.json().message).toContain('Poista ensin sen hyväksyntä');
    }
    await call(w.app, 'DELETE', `/api/v1/baselines/${id}`);
    expect((await call(w.app, 'DELETE', `/api/v1/runs/${run.id}`)).statusCode).toBe(204);
    expect((await call(w.app, 'GET', `${s.baselines}&history=true`)).json().items).toMatchObject([{ id, runId: null, runLabel: 'Kept', comment: 'Good.' }]);
    expect((await call(w.app, 'DELETE', `/api/v1/endpoints/${s.endpoint}`)).statusCode).toBe(204);
  });

  it('can only be completed runs', async () => {
    const w = await makeApp();
    const s = await setUp(w);
    const run = await s.run();
    w.ctx.store.db.prepare("UPDATE runs SET status = 'cancelled' WHERE id = ?").run(run.id);
    expect((await call(w.app, 'POST', '/api/v1/baselines', { runId: run.id, comment: 'x' })).json().error).toBe('run_not_completed');
    expect((await call(w.app, 'GET', `/api/v1/runs/${run.id}/verdict`)).json()).toMatchObject({ runStatus: 'cancelled', status: 'not_judged', reason: 'run_not_completed' });
  });
});

describe('criteria and verdicts', () => {
  it('are empty at first, have a version, and need the level operator', async () => {
    const w = await makeApp();
    const [onni, viewer] = [signedIn(w.app, w.ctx, 'operator', 'Onni'), signedIn(w.app, w.ctx, 'viewer')];
    const s = await setUp(w, onni.call);
    const empty = await viewer.call('GET', s.criteria);
    expect(empty.headers.etag).toBe('"0"');
    expect(empty.json()).toMatchObject({ version: 0, updatedAt: null, criteria: { k: null, recall: { min: null, maxDecreasePoints: null }, criticalQuestions: false } });
    expect((await viewer.call('PUT', s.criteria, {})).statusCode).toBe(403);
    expect((await onni.call('PUT', s.criteria, { recall: { min: 80 } })).json().issues[0].path).toBe('recall.min');
    expect((await onni.call('PUT', s.criteria, { recall: { min: 0.8 } }, { 'if-match': '"0"' })).json()).toMatchObject({ version: 1, criteria: { recall: { min: 0.8, maxDecreasePoints: null } } });
    expect((await onni.call('PUT', s.criteria, {}, { 'if-match': '"0"' })).statusCode).toBe(412);
    expect((await onni.call('GET', `/api/v1/datasets/${s.dataset}/criteria/missing`)).statusCode).toBe(404);
  });

  it('judge a run when it finishes, and later changes do not change the verdict', async () => {
    const w = await makeApp();
    const s = await setUp(w);
    const put = (c: object) => call(w.app, 'PUT', s.criteria, c);
    const good = await s.run('Good');
    expect(good.verdict).toMatchObject({ status: 'not_judged', reason: 'no_criteria', criteria: null });
    expect((await call(w.app, 'POST', `/api/v1/runs/${good.id}/verdict`)).json().error).toBe('no_criteria');
    const approval = (await call(w.app, 'POST', '/api/v1/baselines', { runId: good.id, comment: 'Good.' })).json();
    await put({ recall: { min: 0.5, maxDecreasePoints: 5 }, maxRegressed: 0, criticalQuestions: true });
    // An earlier run can be judged later, but not against itself.
    expect((await call(w.app, 'POST', `/api/v1/runs/${good.id}/verdict`)).json()).toMatchObject({ status: 'not_judged', reason: 'is_baseline' });
    expect((await s.run('Same')).verdict).toMatchObject({ status: 'passed', reasons: [], criteriaVersion: 1 });

    await s.answers(WRONG, false);
    const bad = await s.run('Bad');
    const v = bad.verdict;
    expect(v.status).toBe('failed');
    const results = (await call(w.app, 'GET', `/api/v1/runs/${bad.id}/results`)).json().items;
    expect(results.map((r: { critical: boolean }) => r.critical)).toEqual([false, true]);
    const ids = results.map((r: { questionId: string }) => r.questionId);
    expect(v.reasons).toMatchObject([
      { criterion: 'minimum', metric: 'recall@10', limit: 0.5, value: 0 },
      { criterion: 'max_decrease', metric: 'recall@10', limit: 5, value: 100, runValue: 0, baselineValue: 1 },
      { criterion: 'max_regressed', limit: 0, value: 2, questionIds: ids },
      { criterion: 'critical_questions', limit: 0, value: 1, questionIds: [ids[1]] },
    ]);
    // What the verdict is based on.
    expect(v).toMatchObject({ criteria: { maxRegressed: 0 }, baseline: { id: approval.id, runId: good.id, runLabel: 'Good' }, datasetVersion: 1, endpointVersion: 2, appVersion: APP_VERSION });
    expect(v.datasetUpdatedAt).toBe((await call(w.app, 'GET', `/api/v1/datasets/${s.dataset}`)).json().updatedAt);

    await put({});
    const q2 = (await call(w.app, 'GET', `/api/v1/datasets/${s.dataset}/questions`)).json().items[1];
    await call(w.app, 'PUT', `/api/v1/questions/${q2.id}`, { ...OTHER, critical: false });
    await call(w.app, 'DELETE', `/api/v1/baselines/${approval.id}`);
    expect((await call(w.app, 'GET', `/api/v1/runs/${bad.id}`)).json().verdict).toEqual(v);
    expect((await call(w.app, 'GET', `/api/v1/runs/${bad.id}/results`)).json().items[1].critical).toBe(true);
    await put({ recall: { min: 0 } });
    expect((await call(w.app, 'POST', `/api/v1/runs/${bad.id}/verdict`)).json().error).toBe('already_judged');
    const alone = (await call(w.app, 'GET', `/api/v1/runs/${bad.id}/verdict`)).json();
    expect(alone).toEqual({ runId: bad.id, runStatus: 'completed', datasetId: s.dataset, endpointId: s.endpoint, ...v, acceptance: null });
  });

  it('let a person accept a failed run knowingly, without changing the verdict', async () => {
    const w = await makeApp();
    const [onni, viewer] = [signedIn(w.app, w.ctx, 'operator', 'Onni'), signedIn(w.app, w.ctx, 'viewer')];
    const s = await setUp(w, onni.call);
    await onni.call('PUT', s.criteria, { recall: { min: 0.5 } });
    const good = await s.run();
    expect((await onni.call('PUT', `/api/v1/runs/${good.id}/acceptance`, { comment: 'x' })).json().error).toBe('not_failed');
    await s.answers(WRONG, true);
    const bad = await s.run('Bad');
    const url = `/api/v1/runs/${bad.id}/acceptance`;
    expect((await viewer.call('PUT', url, { comment: 'x' })).statusCode).toBe(403);
    const token = w.ctx.tokens.create({ name: 'Nightly', role: 'operator', days: 1 }).token;
    expect((await call(w.app, 'PUT', url, { comment: 'x' }, { authorization: `Bearer ${token}` })).json().error).toBe('people_only');
    expect((await onni.call('PUT', url, {})).statusCode).toBe(400);
    const accepted = (await onni.call('PUT', url, { comment: 'The source was <moved>.' })).json();
    expect(accepted).toMatchObject({ status: 'failed', acceptance: { comment: 'The source was <moved>.', acceptedBy: { id: onni.person.id, name: 'Onni' } } });

    const comparison: Comparison = (await viewer.call('GET', `/api/v1/comparisons?baseline=${good.id}&candidate=${bad.id}`)).json();
    expect(comparison).toMatchObject({ verdict: bad.verdict, acceptance: accepted.acceptance });
    expect(comparison.questions.map((q) => q.critical)).toEqual([false, true]);

    for (const [base, format] of [[`/api/v1/runs/${bad.id}/report?`, 'rag-quality-studio-run-report'], [`/api/v1/comparisons/report?baseline=${good.id}&candidate=${bad.id}&`, '']] as const) {
      const json = (await viewer.call('GET', `${base}format=json`)).json();
      expect(format ? json.verdict : json.comparison.verdict).toMatchObject({ status: 'failed' });
      const html = (await viewer.call('GET', `${base}format=html&lang=fi`)).body;
      expect(html).toContain('Hylätty');
      expect(html).toContain('Ihminen hyväksyi ajon arviosta huolimatta');
      expect(html).toContain('The source was &lt;moved&gt;.');
      expect(html).toContain('Recall@10: 0,000; vaaditaan vähintään 0,500.');
      expect(html).toContain('ei todista, että vastaukset ovat oikein');
      const csv = (await viewer.call('GET', `${base}format=csv&lang=en`)).body.split('\r\n');
      expect(csv[0]).toMatch(/,critical,(run|candidate)_verdict,(run|candidate)_accepted$/);
      expect([csv[1], csv[2]].map((line) => line!.split(',').slice(-3))).toEqual([['no', 'failed', 'yes'], ['yes', 'failed', 'yes']]);
    }

    expect((await onni.call('DELETE', url)).json()).toMatchObject({ status: 'failed', acceptance: null });
    expect((await onni.call('DELETE', url)).statusCode).toBe(404);
    expect(w.ctx.audit.list(20).items.map((e) => e.action)).toEqual(expect.arrayContaining(['criteria.changed', 'run.accepted', 'run.acceptance_removed']));
    expect(JSON.stringify(w.ctx.audit.list(100).items)).not.toContain('The source was');
  });

  it('are in the demo: the candidate does not meet its criteria', async () => {
    const { app } = await makeApp();
    const demo = (await call(app, 'POST', '/api/v1/demo', { language: 'en' })).json();
    const verdict = (await call(app, 'GET', `/api/v1/runs/${demo.candidateRunId}/verdict`)).json();
    expect(verdict.status).toBe('failed');
    expect(verdict.reasons.map((r: { criterion: string }) => r.criterion)).toEqual(['maximum', 'critical_questions']);
    expect((await call(app, 'GET', `/api/v1/runs/${demo.baselineRunId}/verdict`)).json().reason).toBe('no_criteria');
  });
});

describe('moving the data', () => {
  it('keeps critical marks in JSON and CSV, and reads files without them', async () => {
    const { app, ctx } = await makeApp();
    const s = await setUp({ app, ctx } as World);
    const doc = (await call(app, 'GET', `/api/v1/datasets/${s.dataset}/export`)).json();
    expect(doc.questions.map((q: { critical: boolean }) => q.critical)).toEqual([false, true]);
    const marks = async (id: string) => (await call(app, 'GET', `/api/v1/datasets/${id}/questions`)).json().items.map((q: { critical: boolean }) => q.critical);
    expect(await marks((await call(app, 'POST', '/api/v1/datasets/import', doc)).json().id)).toEqual([false, true]);
    for (const q of doc.questions) delete q.critical;
    expect(await marks((await call(app, 'POST', '/api/v1/datasets/import', doc)).json().id)).toEqual([false, false]);

    const target = (await call(app, 'POST', '/api/v1/datasets', { name: 'CSV' })).json().id;
    const csv = (await call(app, 'GET', `/api/v1/datasets/${s.dataset}/export?format=csv&lang=fi`)).body;
    expect(csv.split('\r\n')[0]).toMatch(/;kriittinen$/);
    expect((await call(app, 'POST', `/api/v1/datasets/${target}/questions/import`, { csv })).statusCode).toBe(201);
    expect(await marks(target)).toEqual([false, true]);
    const wrong = await call(app, 'POST', `/api/v1/datasets/${target}/questions/import`, { csv: 'question,critical\nWhat?,perhaps\n' });
    expect(wrong.json().issues).toEqual([{ path: 'line 2', message: 'Unknown value of critical: perhaps' }]);
  });

  it('keeps criteria, approvals, verdicts and acceptances in the installation export', async () => {
    const w = await makeApp();
    const s = await setUp(w);
    const good = await s.run('Good');
    const gone = await s.run('Gone');
    for (const run of [gone, good]) await call(w.app, 'POST', '/api/v1/baselines', { runId: run.id, comment: 'Fine.' });
    await call(w.app, 'DELETE', `/api/v1/runs/${gone.id}`);
    await call(w.app, 'PUT', s.criteria, { maxRegressed: 0, criticalQuestions: true });
    await s.answers(WRONG, false);
    const bad = await s.run('Bad');
    await call(w.app, 'PUT', `/api/v1/runs/${bad.id}/acceptance`, { comment: 'Known.' });
    const first = (await call(w.app, 'GET', '/api/v1/export')).json();
    expect(first.counts).toMatchObject({ criteria: 1, baselines: 2, runs: 2 });

    const target = await makeApp();
    const bent = (change: object) => call(target.app, 'POST', '/api/v1/import', { ...first, data: { ...first.data, ...change } });
    const current = first.data.baselines.find((b: Baseline) => b.endedAt === null);
    expect((await bent({ baselines: [{ ...current, runId: null }] })).json().issues[0].path).toBe('data.baselines.0.runId');
    expect((await bent({ baselines: [current, { ...current, id: 'another' }] })).statusCode).toBe(400);
    expect((await bent({ criteria: [{ ...first.data.criteria[0], endpointId: 'missing' }] })).statusCode).toBe(400);
    const done = await call(target.app, 'POST', '/api/v1/import', first);
    expect(done.statusCode, done.body).toBe(200);
    const second = (await call(target.app, 'GET', '/api/v1/export')).json();
    expect({ ...second, exportedAt: '' }).toEqual({ ...first, exportedAt: '' });
    expect((await call(target.app, 'GET', `/api/v1/runs/${bad.id}/verdict`)).json()).toEqual((await call(w.app, 'GET', `/api/v1/runs/${bad.id}/verdict`)).json());
  });

  it('reads an export of an earlier version', async () => {
    const w = await makeApp();
    await (await setUp(w)).run('Old');
    const doc = (await call(w.app, 'GET', '/api/v1/export')).json();
    delete doc.data.criteria;
    delete doc.data.baselines;
    for (const q of doc.data.datasets[0].questions) delete q.critical;
    for (const r of doc.data.runs) {
      for (const key of ['verdict', 'acceptance', 'datasetVersion', 'datasetUpdatedAt', 'endpointVersion']) delete r[key];
      for (const x of r.results) delete x.critical;
    }
    const target = await makeApp();
    const res = await call(target.app, 'POST', '/api/v1/import', doc);
    expect(res.statusCode, res.body).toBe(200);
    expect((await call(target.app, 'GET', '/api/v1/runs')).json().items[0]).toMatchObject({ datasetVersion: null, verdict: { status: 'not_judged', reason: 'no_criteria' }, acceptance: null, approvedBaseline: false });
  });

  it('leaves the runs of the demo dataset out of the export, so that it can be imported', async () => {
    const w = await makeApp();
    const demo = (await call(w.app, 'POST', '/api/v1/demo', { language: 'en' })).json();
    const s = await setUp(w);
    const demoRun: Run = (await call(w.app, 'GET', `/api/v1/runs/${demo.baselineRunId}`)).json();
    const own = await s.run('Own');
    for (const body of [{ datasetId: demo.datasetId, endpointId: s.endpoint }, { datasetId: s.dataset, endpointId: demoRun.endpointId }]) {
      await w.ctx.runner.wait((await call(w.app, 'POST', '/api/v1/runs', body)).json().id);
    }
    const doc = (await call(w.app, 'GET', '/api/v1/export')).json();
    expect(doc.data.runs).toHaveLength(2);
    expect(doc.data.runs.map((r: Run) => r.endpointId)).toEqual([own.endpointId, null]);
    expect((await call((await makeApp()).app, 'POST', '/api/v1/import', doc)).statusCode).toBe(200);
  });

  it('updates a database of 0.2 without losing anything', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rqs-'));
    const path = join(dir, 'old.db');
    try {
      const old = new DatabaseSync(path);
      old.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
      for (const m of MIGRATIONS.slice(0, 4)) {
        old.exec(m.sql);
        old.prepare('INSERT INTO schema_migrations VALUES (?, ?, ?)').run(m.version, m.name, '2026-12-27');
      }
      const at = '2026-12-27T10:00:00.000Z';
      const snapshot = JSON.stringify({ id: 'e1', name: 'Old endpoint', adapter: 'fixture', settings: { topK: 5, timeoutMs: 1000, maxResponseBytes: 1024, abstention: { useFlag: true, emptyCitations: false, phrases: [] }, rest: null, fixture: null } });
      old.exec(`INSERT INTO installation VALUES ('11111111-1111-4111-8111-111111111111', '${at}');
        INSERT INTO datasets (id, name, language, source_id_pattern, created_at, updated_at) VALUES ('d1', 'Old', 'en', '.+', '${at}', '${at}');
        INSERT INTO questions (id, dataset_id, position, text, kind, expected_sources, created_at, updated_at) VALUES ('q1', 'd1', 1, 'Old question', 'abstain', '[]', '${at}', '${at}');
        INSERT INTO runs (id, dataset_id, dataset_name, endpoint_snapshot, status, k_values, concurrency, created_at) VALUES ('r1', 'd1', 'Old', '${snapshot}', 'completed', '[5]', 1, '${at}');
        INSERT INTO run_results (id, run_id, question_id, position, ref, question_text, kind, expected_sources, status) VALUES ('x1', 'r1', 'q1', 1, '', 'Old question', 'abstain', '[]', 'ok');`);
      old.close();
      const db = openDatabase(path);
      const { app } = await buildApp({ config: testConfig(), db });
      expect((await call(app, 'GET', '/api/v1/datasets/d1/questions')).json().items).toMatchObject([{ id: 'q1', text: 'Old question', critical: false }]);
      expect((await call(app, 'GET', '/api/v1/runs/r1')).json()).toMatchObject({ status: 'completed', verdict: { status: 'not_judged', reason: 'no_criteria' }, approvedBaseline: false });
      expect((await call(app, 'GET', '/api/v1/runs/r1/results')).json().items).toMatchObject([{ id: 'x1', critical: false }]);
      await app.close();
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

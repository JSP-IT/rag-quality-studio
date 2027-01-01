// The figures for the start page of another application, and who may read them from there.
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { failedLatest } from '../src/domain/pairs.ts';
import { endpointInput, questionInput } from '../src/domain/validation.ts';
import type { Summary } from '../src/domain/types.ts';
import { call, fixtureEndpoint, makeApp, QUESTION, signedIn } from './helpers.ts';

const ORIGIN = 'https://workbench.example.com';
const URL_ = '/api/v1/summary';
type World = Awaited<ReturnType<typeof makeApp>>;

const answer = (ok: boolean) => ({ retrieved: [{ id: ok ? 'travel#approval' : 'other' }], answer: 'Secret answer', citations: [{ id: ok ? 'travel#approval' : 'other' }] });
const fixture = (first: boolean, second: boolean) =>
  endpointInput.parse(fixtureEndpoint([{ ref: 'q-1', response: answer(first) }, { ref: 'q-2', response: answer(second) }], 'Endpoint title'));

let second = 0;
/** A dataset with two questions and an endpoint; `run` runs it with right or wrong answers. */
function setUp(w: World) {
  const dataset = w.ctx.store.createDataset({ name: 'Dataset title', description: '', language: 'en', sourceIdPattern: '.+', judgeAuthorised: false });
  for (const ref of ['q-1', 'q-2']) w.ctx.store.createQuestion(dataset.id, questionInput.parse({ ...QUESTION, ref }));
  const endpoint = w.ctx.store.createEndpoint(fixture(true, true));
  /** A run that has not been started. */
  const queue = () =>
    w.ctx.store.createRun({
      dataset,
      endpoint: w.ctx.store.requireEndpoint(endpoint.id),
      judge: null,
      input: { datasetId: dataset.id, endpointId: endpoint.id, label: 'Run title', kValues: [1, 5], concurrency: 1, judgeId: null },
      questions: w.ctx.store.allQuestions(dataset.id),
      // A second apart, so that the order is certain.
      createdAt: new Date(Date.UTC(2027, 0, 1, 10, 0, second++)).toISOString(),
    });
  const run = async (first: boolean, second: boolean) => {
    w.ctx.store.updateEndpoint(endpoint.id, fixture(first, second));
    const started = queue();
    w.ctx.runner.start(started.id);
    await w.ctx.runner.wait(started.id);
    return started.id;
  };
  return { dataset, endpoint, queue, run };
}

const itemsOf = (s: Summary) => Object.fromEntries(s.items.map((i) => [i.key, i]));

describe('the summary', () => {
  it('has the figures of the latest completed run and the paths that show them', async () => {
    const w = await makeApp();
    const viewer = signedIn(w.app, w.ctx, 'viewer');
    const get = async (): Promise<Summary> => (await viewer.call('GET', URL_)).json();
    expect(await get()).toEqual({
      version: 1,
      items: [
        { key: 'runs.running', value: 0, unit: 'count', attention: false, path: '/#/runs?show=running' },
        { key: 'verdict.failed', value: 0, unit: 'count', attention: false, path: '/#/runs?show=failed' },
      ],
    });

    const s = setUp(w);
    const first = await s.run(true, true);
    // The first run has nothing to be compared with.
    expect(Object.keys(itemsOf(await get()))).toEqual(['runs.running', 'quality.hit', 'verdict.failed']);
    const second = await s.run(true, false);
    expect(itemsOf(await get())).toMatchObject({
      'quality.hit': { value: 50, unit: 'percent', attention: false, path: `/#/runs/${second}` },
      'questions.regressed': { value: 1, of: 2, unit: 'count', attention: true, path: `/#/compare?baseline=${first}&candidate=${second}` },
    });
    // Without an approved baseline a bad run is soon the one to compare with. An approved one stays.
    const third = await s.run(true, false);
    expect(itemsOf(await get())['questions.regressed']).toMatchObject({ value: 0, attention: false });
    w.ctx.store.approveBaseline(w.ctx.store.requireRun(first), 'Good.', { id: null, name: 'Aino' });
    expect(itemsOf(await get())['questions.regressed']).toMatchObject({ value: 1, attention: true, path: `/#/compare?baseline=${first}&candidate=${third}` });
    // The approved baseline itself is not compared with anything.
    w.ctx.store.approveBaseline(w.ctx.store.requireRun(third), 'Good.', { id: null, name: 'Aino' });
    expect(itemsOf(await get())['questions.regressed']).toBeUndefined();
  });

  it('counts the datasets and endpoints whose latest run failed, like the runs page', async () => {
    const w = await makeApp();
    const viewer = signedIn(w.app, w.ctx, 'viewer');
    const count = async () => {
      const item = itemsOf((await viewer.call('GET', URL_)).json())['verdict.failed']!;
      expect(item.attention).toBe(item.value > 0);
      expect(failedLatest(w.ctx.store.listRuns(200).items).length).toBe(item.value);
      return item.value;
    };
    const [a, b] = [setUp(w), setUp(w)];
    for (const s of [a, b]) w.ctx.store.setCriteria(s.dataset.id, s.endpoint.id, { ...w.ctx.store.getCriteria(s.dataset.id, s.endpoint.id).criteria, mrr: { min: 0.9, maxDecreasePoints: null } });
    await a.run(false, false);
    const bad = await a.run(false, true);
    expect(await count()).toBe(1);
    await b.run(false, true);
    expect(await count()).toBe(2);
    await b.run(true, true);
    expect(await count()).toBe(1);
    w.ctx.store.setAcceptance(bad, { comment: 'Known.', acceptedBy: { id: null, name: 'Aino' }, acceptedAt: w.ctx.store.now() });
    expect(await count()).toBe(0);
  });

  it('tells how many runs are in progress', async () => {
    const w = await makeApp();
    setUp(w).queue();
    expect(itemsOf((await call(w.app, 'GET', URL_)).json())['runs.running']).toMatchObject({ value: 1, attention: false });
  });

  it('tells only administrators when the tokens of programs end, and nobody anything else', async () => {
    let now = new Date('2027-01-01T10:00:00Z');
    const w = await makeApp({}, { now: () => now });
    w.ctx.tokens.create({ name: 'Old program', role: 'viewer', days: 1 });
    now = new Date('2027-01-03T10:00:00Z');
    const made = w.ctx.tokens.create({ name: 'Nightly program', role: 'operator', days: 30 });
    const s = setUp(w);
    await s.run(true, false);
    const admin = signedIn(w.app, w.ctx, 'admin', 'Aino Example');
    const seen = await admin.call('GET', URL_);
    expect((seen.json() as Summary).keys).toEqual([{ key: 'programToken', name: 'Nightly program', expiresOn: '2027-02-02', path: '/#/people' }]);
    for (const text of [made.token, made.program.id, 'rqs_', 'title', 'Secret', 'travel', 'Aino', '@']) expect(seen.body).not.toContain(text);
    for (const role of ['viewer', 'auditor', 'operator'] as const) {
      const body = (await signedIn(w.app, w.ctx, role).call('GET', URL_)).json() as Summary;
      expect(body).not.toHaveProperty('keys');
      expect(body.items).toEqual((seen.json() as Summary).items);
    }
  });

  it('does not make a session longer, and writes nothing', async () => {
    let now = new Date('2027-01-01T10:00:00Z');
    const w = await makeApp({}, { now: () => now });
    const viewer = signedIn(w.app, w.ctx, 'viewer');
    const all = () => JSON.stringify([w.ctx.store.db.prepare('SELECT * FROM sessions').all(), w.ctx.audit.list(50).items]);
    const before = all();
    for (let hour = 0; hour < 12; hour++) {
      expect((await viewer.call('GET', URL_)).statusCode).toBe(200);
      now = new Date(now.getTime() + 3_600_000);
    }
    expect(all()).toBe(before);
    expect((await viewer.call('GET', URL_)).statusCode).toBe(401);
  });
});

describe('reading the summary from another origin', () => {
  const cors = (res: { headers: Record<string, unknown> }) => Object.keys(res.headers).filter((h) => h.startsWith('access-control'));

  it('is allowed for the one origin that is set, and tells also when one has to sign in', async () => {
    const w = await makeApp({ summaryOrigin: ORIGIN });
    const viewer = signedIn(w.app, w.ctx, 'viewer');
    for (const [res, status] of [[await viewer.call('GET', URL_, undefined, { origin: ORIGIN }), 200], [await call(w.app, 'GET', `${URL_}?x=1`, undefined, { origin: ORIGIN }), 401]] as const) {
      expect(res.statusCode).toBe(status);
      expect(res.headers).toMatchObject({ 'access-control-allow-origin': ORIGIN, 'access-control-allow-credentials': 'true', vary: 'Origin', 'cache-control': 'no-store' });
      expect(cors(res)).toHaveLength(2);
    }
  });

  it('is not allowed for other origins, paths and methods, or without the setting', async () => {
    const w = await makeApp({ summaryOrigin: ORIGIN });
    const viewer = signedIn(w.app, w.ctx, 'viewer');
    for (const origin of ['https://other.example.com', 'http://workbench.example.com', `${ORIGIN}:8443`, `${ORIGIN}.evil.example`, 'null', '*', '']) {
      const res = await viewer.call('GET', URL_, undefined, { origin });
      expect(cors(res), origin).toEqual([]);
      expect(res.headers.vary).toBe('Origin');
    }
    for (const [method, url] of [['GET', '/api/v1/info'], ['GET', '/api/v1/runs'], ['GET', `${URL_}/`], ['GET', '/healthz'], ['POST', URL_], ['OPTIONS', URL_], ['HEAD', URL_], ['DELETE', '/api/v1/session']] as const) {
      expect(cors(await viewer.call(method, url, undefined, { origin: ORIGIN })), `${method} ${url}`).toEqual([]);
    }
    const off = await makeApp();
    const res = await signedIn(off.app, off.ctx, 'viewer').call('GET', URL_, undefined, { origin: ORIGIN });
    expect([res.statusCode, cors(res), res.headers.vary]).toEqual([200, [], undefined]);
  });

  it('needs a setting that is exactly an origin', () => {
    expect(loadConfig({}).summaryOrigin).toBeNull();
    expect(loadConfig({ SUMMARY_ORIGIN: ' ' }).summaryOrigin).toBeNull();
    for (const good of [ORIGIN, 'http://localhost:8090']) expect(loadConfig({ SUMMARY_ORIGIN: good }).summaryOrigin).toBe(good);
    for (const bad of ['*', 'null', 'workbench.example.com', `${ORIGIN}/`, `${ORIGIN}/start`, 'https://Workbench.example.com', `${ORIGIN},https://b.example.com`, `${ORIGIN}:443`, 'ftp://example.com', 'https://user@example.com', 'https://*.example.com']) {
      expect(() => loadConfig({ SUMMARY_ORIGIN: bad }), bad).toThrow(/SUMMARY_ORIGIN must be one origin/);
    }
  });
});

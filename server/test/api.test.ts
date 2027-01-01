import { describe, expect, it } from 'vitest';
import type { HttpRequest, Transport } from '../src/adapters/transport.ts';
import { AdapterError } from '../src/adapters/types.ts';
import type { Comparison, Run } from '../src/domain/types.ts';
import { call, fixtureEndpoint, makeApp, QUESTION } from './helpers.ts';

async function datasetWithQuestions(app: Awaited<ReturnType<typeof makeApp>>['app'], questions: object[] = [QUESTION]) {
  const ds = (await call(app, 'POST', '/api/v1/datasets', { name: 'Handbook', language: 'en' })).json();
  for (const q of questions) {
    const res = await call(app, 'POST', `/api/v1/datasets/${ds.id}/questions`, q);
    expect(res.statusCode).toBe(201);
  }
  return ds as { id: string };
}

async function finishedRun(ctx: Awaited<ReturnType<typeof makeApp>>['ctx'], app: Awaited<ReturnType<typeof makeApp>>['app'], body: Record<string, unknown>): Promise<Run> {
  const res = await call(app, 'POST', '/api/v1/runs', body);
  expect(res.statusCode, res.body).toBe(202);
  await ctx.runner.wait(res.json().id);
  return (await call(app, 'GET', `/api/v1/runs/${res.json().id}`)).json();
}

describe('API basics', () => {
  it('serves health, info and the OpenAPI document', async () => {
    const { app } = await makeApp();
    expect((await call(app, 'GET', '/healthz')).json()).toEqual({ status: 'ok' });
    const info = (await call(app, 'GET', '/api/v1/info')).json();
    expect(info).toMatchObject({ app: 'rag-quality-studio', authRequired: false, authenticated: true, signIn: 'open', person: null, judgeEnabled: false, secretsAvailable: true, allowPrivateNetworks: false });
    expect(info.installationId).toMatch(/^[0-9a-f-]{36}$/);
    const doc = (await call(app, 'GET', '/api/v1/openapi.json')).json();
    expect(doc.openapi).toBe('3.1.0');
  });

  it('sends security headers and no-store on the API', async () => {
    const { app } = await makeApp();
    const res = await call(app, 'GET', '/api/v1/datasets');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('answers errors with a stable code and a translated message', async () => {
    const { app } = await makeApp();
    const en = await call(app, 'GET', '/api/v1/datasets/nope');
    expect(en.statusCode).toBe(404);
    expect(en.json()).toEqual({ error: 'not_found', message: 'Not found.' });
    const fi = await call(app, 'POST', '/api/v1/datasets', { name: '' }, { 'accept-language': 'fi-FI,fi;q=0.9' });
    expect(fi.statusCode).toBe(400);
    expect(fi.json().error).toBe('validation');
    expect(fi.json().message).toBe('Joitakin kenttiä puuttuu tai ne ovat virheellisiä.');
    expect(fi.json().issues[0].path).toBe('name');
    const bad = await app.inject({ method: 'POST', url: '/api/v1/datasets', headers: { host: '127.0.0.1', 'x-requested-with': 'rag-quality-studio', 'content-type': 'application/json' }, payload: '{bad' });
    expect(bad.json().error).toBe('invalid_json');
  });

  it('refuses changes without the CSRF header and unknown host names', async () => {
    const { app } = await makeApp();
    const csrf = await app.inject({ method: 'POST', url: '/api/v1/datasets', headers: { host: '127.0.0.1', 'content-type': 'application/json' }, payload: '{"name":"x"}' });
    expect(csrf.statusCode).toBe(403);
    expect(csrf.json().error).toBe('forbidden');
    const host = await call(app, 'GET', '/api/v1/datasets', undefined, { host: 'attacker.example.com' });
    expect(host.statusCode).toBe(403);
    expect(host.json().error).toBe('forbidden_host');
    const { app: proxied } = await makeApp({ publicUrl: 'https://rag.example.com' });
    expect((await call(proxied, 'GET', '/api/v1/datasets', undefined, { host: 'rag.example.com' })).statusCode).toBe(200);
  });

  it('requires the admin token when it is set', async () => {
    const token = 'a-long-admin-token-for-tests';
    const { app } = await makeApp({ adminToken: token });
    const anon = await call(app, 'GET', '/api/v1/datasets');
    expect(anon.statusCode).toBe(401);
    expect(anon.headers['www-authenticate']).toContain('Bearer');
    expect((await call(app, 'GET', '/api/v1/info')).json()).toMatchObject({ authRequired: true, authenticated: false, signIn: 'token', permissions: [], installationId: '' });
    // A program with the bearer token needs no CSRF header.
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/datasets',
      headers: { host: 'anything.example.com', authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      payload: '{"name":"Programmatic"}',
    });
    expect(created.statusCode).toBe(201);
    expect((await call(app, 'POST', '/api/v1/session', { token: 'wrong' })).statusCode).toBe(401);
    const login = await call(app, 'POST', '/api/v1/session', { token });
    expect(login.statusCode).toBe(204);
    const cookie = String(login.headers['set-cookie']);
    expect(cookie).toMatch(/rqs_session=[^;]+; Path=\/; HttpOnly; SameSite=Strict/);
    const session = cookie.split(';')[0]!;
    expect((await call(app, 'GET', '/api/v1/datasets', undefined, { cookie: session })).statusCode).toBe(200);
    await call(app, 'DELETE', '/api/v1/session', undefined, { cookie: session });
    expect((await call(app, 'GET', '/api/v1/datasets', undefined, { cookie: session })).statusCode).toBe(401);
  });
});

describe('datasets and questions', () => {
  it('creates, pages, versions and deletes', async () => {
    let t = Date.parse('2026-12-18T10:00:00Z');
    const { app } = await makeApp({}, { now: () => new Date((t += 1000)) });
    for (const name of ['A', 'B', 'C']) await call(app, 'POST', '/api/v1/datasets', { name, unknownField: true });
    const first = (await call(app, 'GET', '/api/v1/datasets?limit=2')).json();
    expect(first.items.map((d: { name: string }) => d.name)).toEqual(['C', 'B']);
    const second = (await call(app, 'GET', `/api/v1/datasets?limit=2&cursor=${first.nextCursor}`)).json();
    expect(second.items.map((d: { name: string }) => d.name)).toEqual(['A']);
    expect(second.nextCursor).toBeNull();
    expect((await call(app, 'GET', '/api/v1/datasets?cursor=garbage')).statusCode).toBe(400);
    expect((await call(app, 'GET', '/api/v1/datasets?limit=500')).statusCode).toBe(400);

    const id = second.items[0].id;
    const got = await call(app, 'GET', `/api/v1/datasets/${id}`);
    expect(got.headers.etag).toBe('"1"');
    expect(got.json().unknownField).toBeUndefined();
    const updated = await call(app, 'PUT', `/api/v1/datasets/${id}`, { name: 'A2' }, { 'if-match': '"1"' });
    expect(updated.statusCode).toBe(200);
    expect(updated.headers.etag).toBe('"2"');
    const stale = await call(app, 'PUT', `/api/v1/datasets/${id}`, { name: 'A3' }, { 'if-match': '"1"' });
    expect(stale.statusCode).toBe(412);
    expect(stale.json().error).toBe('version_mismatch');
    expect((await call(app, 'GET', `/api/v1/datasets/${id}`)).json().name).toBe('A2');
    expect((await call(app, 'DELETE', `/api/v1/datasets/${id}`)).statusCode).toBe(204);
    expect((await call(app, 'GET', `/api/v1/datasets/${id}`)).statusCode).toBe(404);
  });

  it('records the time of the model authorisation', async () => {
    const { app } = await makeApp();
    const ds = (await call(app, 'POST', '/api/v1/datasets', { name: 'X' })).json();
    expect(ds.judgeAuthorised).toBe(false);
    const on = (await call(app, 'PUT', `/api/v1/datasets/${ds.id}`, { name: 'X', judgeAuthorised: true })).json();
    expect(on.judgeAuthorisedAt).not.toBeNull();
    const off = (await call(app, 'PUT', `/api/v1/datasets/${ds.id}`, { name: 'X', judgeAuthorised: false })).json();
    expect(off.judgeAuthorisedAt).toBeNull();
  });

  it('validates questions', async () => {
    const { app } = await makeApp();
    const ds = await datasetWithQuestions(app);
    const dup = await call(app, 'POST', `/api/v1/datasets/${ds.id}/questions`, QUESTION);
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error).toBe('duplicate_ref');
    const noSources = await call(app, 'POST', `/api/v1/datasets/${ds.id}/questions`, { text: 'Q', kind: 'answerable' });
    expect(noSources.json().issues[0].path).toBe('expectedSources');
    const abstainWithSources = await call(app, 'POST', `/api/v1/datasets/${ds.id}/questions`, { text: 'Q', kind: 'abstain', expectedSources: [{ id: 'a' }] });
    expect(abstainWithSources.statusCode).toBe(400);
    const badRef = await call(app, 'POST', `/api/v1/datasets/${ds.id}/questions`, { ref: 'has space', text: 'Q', kind: 'abstain' });
    expect(badRef.statusCode).toBe(400);
    const page = (await call(app, 'GET', `/api/v1/datasets/${ds.id}/questions`)).json();
    expect(page.items[0]).toMatchObject({ ref: 'q-1', kind: 'answerable', position: 1, expectedSources: QUESTION.expectedSources });
  });

  it('exports and imports datasets as JSON and CSV', async () => {
    const { app } = await makeApp();
    const ds = await datasetWithQuestions(app, [QUESTION, { ref: 'q-2', text: 'Who is the CEO, "really"?', kind: 'abstain', tags: ['privacy', 'hr'] }]);
    const json = await call(app, 'GET', `/api/v1/datasets/${ds.id}/export`);
    expect(json.headers['content-disposition']).toMatch(/attachment; filename="dataset-handbook\.json"/);
    const doc = json.json();
    expect(doc).toMatchObject({ format: 'rag-quality-studio-dataset', formatVersion: 1 });
    const imported = await call(app, 'POST', '/api/v1/datasets/import', doc);
    expect(imported.statusCode).toBe(201);
    expect(imported.json().id).not.toBe(ds.id);
    expect(imported.json().questionCount).toBe(2);
    expect((await call(app, 'POST', '/api/v1/datasets/import', { ...doc, formatVersion: 2 })).json().error).toBe('unsupported_format');

    const csv = await call(app, 'GET', `/api/v1/datasets/${ds.id}/export?format=csv&lang=fi`);
    expect(csv.body.startsWith('\uFEFFviite;kysymys;tyyppi')).toBe(true);
    const target = (await call(app, 'POST', '/api/v1/datasets', { name: 'From CSV' })).json();
    const res = await call(app, 'POST', `/api/v1/datasets/${target.id}/questions/import`, { csv: csv.body });
    expect(res.json()).toEqual({ imported: 2 });
    const questions = (await call(app, 'GET', `/api/v1/datasets/${target.id}/questions`)).json().items;
    expect(questions[1]).toMatchObject({ text: 'Who is the CEO, "really"?', kind: 'abstain', tags: ['privacy', 'hr'] });
    expect(questions[0].expectedSources).toEqual(QUESTION.expectedSources);
    const bad = await call(app, 'POST', `/api/v1/datasets/${target.id}/questions/import`, { csv: 'question,kind\nQ,maybe\n,answerable' });
    expect(bad.statusCode).toBe(400);
    expect((await call(app, 'GET', `/api/v1/datasets/${target.id}`)).json().questionCount).toBe(2);
  });
});

describe('endpoints and credentials', () => {
  it('never returns, logs or exports a stored credential', async () => {
    const { app } = await makeApp();
    const ep = (
      await call(app, 'POST', '/api/v1/endpoints', {
        name: 'REST',
        adapter: 'rest',
        settings: { rest: { url: 'https://rag.example.com/query' } },
      })
    ).json();
    expect(ep.settings.rest.mapping.retrievedPath).toBe('$.retrieved');
    expect(ep.settings.fixture).toBeNull();
    const withSecret = await call(app, 'PUT', `/api/v1/endpoints/${ep.id}/secret`, { secret: 'very-secret-api-key' });
    expect(withSecret.json().hasSecret).toBe(true);
    for (const url of [`/api/v1/endpoints/${ep.id}`, '/api/v1/endpoints', '/api/v1/export']) {
      expect((await call(app, 'GET', url)).body).not.toContain('very-secret-api-key');
    }
    expect((await call(app, 'DELETE', `/api/v1/endpoints/${ep.id}/secret`)).json().hasSecret).toBe(false);
  });

  it('refuses to store credentials without SECRET_KEY', async () => {
    const { app } = await makeApp({ secretKey: null });
    const ep = (await call(app, 'POST', '/api/v1/endpoints', fixtureEndpoint([]))).json();
    const res = await call(app, 'PUT', `/api/v1/endpoints/${ep.id}/secret`, { secret: 'x' });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toBe('secret_key_missing');
  });

  it('refuses literal private addresses and reserved headers when saving', async () => {
    const { app } = await makeApp();
    const local = await call(app, 'POST', '/api/v1/endpoints', { name: 'L', adapter: 'rest', settings: { rest: { url: 'http://127.0.0.1:9/q' } } });
    expect(local.statusCode).toBe(400);
    expect(local.json().issues[0].path).toBe('settings.rest.url');
    const header = await call(app, 'POST', '/api/v1/endpoints', { name: 'H', adapter: 'rest', settings: { rest: { url: 'https://rag.example.com', headers: { Authorization: 'x' } } } });
    expect(header.statusCode).toBe(400);
    const { app: open } = await makeApp({ allowPrivateNetworks: true });
    expect((await call(open, 'POST', '/api/v1/endpoints', { name: 'L', adapter: 'rest', settings: { rest: { url: 'http://127.0.0.1:9/q' } } })).statusCode).toBe(201);
  });

  it('tests an endpoint and shows the mapped response', async () => {
    const { app } = await makeApp();
    const ep = (
      await call(app, 'POST', '/api/v1/endpoints', fixtureEndpoint([{ ref: 'q-1', response: { retrieved: [{ id: 'a' }], answer: "I don't know", citations: [], abstained: false } }]))
    ).json();
    const ok = (await call(app, 'POST', `/api/v1/endpoints/${ep.id}/test`, { questionRef: 'q-1' })).json();
    expect(ok).toMatchObject({ ok: true, retrieved: [{ id: 'a', rank: 1 }], abstention: { detected: true, reasons: ["phrase:I don't know"] } });
    const missing = (await call(app, 'POST', `/api/v1/endpoints/${ep.id}/test`, {})).json();
    expect(missing).toMatchObject({ ok: false, errorCode: 'not_in_fixture' });
  });
});

describe('runs', () => {
  it('evaluates a dataset through a fixture endpoint and writes reports', async () => {
    const { app, ctx } = await makeApp();
    const ds = await datasetWithQuestions(app, [
      QUESTION,
      { ref: 'q-2', text: 'Out of scope <script>alert(1)</script>', kind: 'abstain' },
      { ref: 'q-3', text: 'Fails', kind: 'answerable', expectedSources: [{ id: 'x' }] },
    ]);
    const ep = (
      await call(
        app,
        'POST',
        '/api/v1/endpoints',
        fixtureEndpoint([
          { ref: 'q-1', response: { retrieved: [{ id: 'other' }, { id: 'travel#approval' }], answer: 'Fourteen days.', citations: [{ id: 'travel#approval' }, { id: 'ghost' }] } },
          { ref: 'q-2', response: { retrieved: [], answer: "I don't know <b>this</b>.", citations: [], abstained: false } },
          { ref: 'q-3', error: 'timeout' },
        ]),
      )
    ).json();
    const run = await finishedRun(ctx, app, { datasetId: ds.id, endpointId: ep.id, label: 'First <run>', kValues: [3, 1, 3] });
    expect(run.status).toBe('completed');
    expect(run.kValues).toEqual([1, 3]);
    expect(run.progress).toEqual({ done: 3, total: 3 });
    const s = run.summary!;
    expect(s.errors).toBe(1);
    // q-1: RR 1/2; q-3 failed: 0 → MRR 0.25.
    expect(s.retrieval.mrr).toBe(0.25);
    // q-1: recall@3 = 1/2 (one of the two expected sources); q-3 failed: 0.
    expect(s.retrieval.meanRecall['3']).toBe(0.25);
    expect(s.citations.notRetrieved).toBe(1);
    expect(s.abstention.correctAbstentions).toBe(1);
    expect(s.answers).toBeNull();

    const results = (await call(app, 'GET', `/api/v1/runs/${run.id}/results?limit=2`)).json();
    expect(results.items).toHaveLength(2);
    expect(results.nextCursor).not.toBeNull();
    const rest = (await call(app, 'GET', `/api/v1/runs/${run.id}/results?cursor=${results.nextCursor}`)).json();
    expect(rest.items[0]).toMatchObject({ ref: 'q-3', status: 'error', errorCode: 'timeout' });

    const html = await call(app, 'GET', `/api/v1/runs/${run.id}/report?format=html&lang=fi`);
    expect(html.headers['content-security-policy']).toContain("default-src 'none'");
    expect(html.headers['content-disposition']).toContain('.html');
    expect(html.body).toContain('<html lang="fi">');
    expect(html.body).not.toContain('<script>alert(1)</script>');
    expect(html.body).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html.body).not.toContain('<run>');
    expect(html.body).toContain('Haun laatu');
    expect(html.body).toContain('subjektiivinen, mallipohjainen');
    expect(html.body).toContain('eivät todista');
    const csv = await call(app, 'GET', `/api/v1/runs/${run.id}/report?format=csv&lang=en`);
    expect(csv.body.startsWith('\uFEFFref,question,kind,status')).toBe(true);
    const json = (await call(app, 'GET', `/api/v1/runs/${run.id}/report`)).json();
    expect(json).toMatchObject({ format: 'rag-quality-studio-run-report', formatVersion: 1, answerEvaluation: null });
    expect(json.notice).toMatch(/do not prove/);
    expect(Object.keys(json)).toEqual(expect.arrayContaining(['retrieval', 'citations', 'abstention', 'answerEvaluation']));
  });

  it('uses the REST adapter with the stored credential and redacts it from errors', async () => {
    const seen: HttpRequest[] = [];
    const transport: Transport = async (req) => {
      seen.push(req);
      if (req.body?.includes('fail')) throw new AdapterError('network', `connection refused while sending ${req.headers.authorization}`);
      return { status: 200, contentType: 'application/json', body: JSON.stringify({ retrieved: [{ id: 'travel#approval' }], answer: 'Yes', citations: [{ id: 'travel#approval' }] }) };
    };
    const { app, ctx } = await makeApp({}, { transport });
    const ds = await datasetWithQuestions(app, [QUESTION, { ref: 'q-2', text: 'please fail', kind: 'answerable', expectedSources: [{ id: 'a' }] }]);
    const ep = (await call(app, 'POST', '/api/v1/endpoints', { name: 'REST', adapter: 'rest', settings: { rest: { url: 'https://rag.example.com/q' } } })).json();
    await call(app, 'PUT', `/api/v1/endpoints/${ep.id}/secret`, { secret: 'token-123456' });
    const run = await finishedRun(ctx, app, { datasetId: ds.id, endpointId: ep.id, concurrency: 1 });
    expect(seen[0]!.headers.authorization).toBe('Bearer token-123456');
    expect(JSON.parse(seen[0]!.body!)).toMatchObject({ contract: 'rag-evaluation/1', question: QUESTION.text, topK: 10 });
    const results = (await call(app, 'GET', `/api/v1/runs/${run.id}/results`)).json().items;
    expect(results[1].errorMessage).toContain('[redacted]');
    expect(JSON.stringify(results)).not.toContain('token-123456');
    expect((await call(app, 'GET', `/api/v1/runs/${run.id}/report?format=html`)).body).not.toContain('token-123456');
  });

  it('refuses a model judge unless it is enabled and the dataset authorises it', async () => {
    const { app } = await makeApp();
    expect((await call(app, 'POST', '/api/v1/judges', { name: 'J', url: 'https://llm.example.com/v1/chat/completions', model: 'm' })).json().error).toBe('judge_disabled');
    const ds = await datasetWithQuestions(app);
    const ep = (await call(app, 'POST', '/api/v1/endpoints', fixtureEndpoint([]))).json();
    const res = await call(app, 'POST', '/api/v1/runs', { datasetId: ds.id, endpointId: ep.id, judgeId: 'abc' });
    expect(res.json().error).toBe('judge_disabled');
  });

  it('keeps the subjective answer evaluation apart when it is used', async () => {
    const { app, ctx } = await makeApp({ judgeEnabled: true }, { judgeFactory: () => ({ evaluate: async () => ({ score: 4, rationale: 'Plausible.' }) }) });
    const ds = await datasetWithQuestions(app);
    const ep = (
      await call(app, 'POST', '/api/v1/endpoints', fixtureEndpoint([{ ref: 'q-1', response: { retrieved: [{ id: 'travel#approval' }], answer: '14 days', citations: [{ id: 'travel#approval' }] } }]))
    ).json();
    const judge = (await call(app, 'POST', '/api/v1/judges', { name: 'Judge', url: 'https://llm.example.com/v1/chat/completions', model: 'example-model' })).json();
    const refused = await call(app, 'POST', '/api/v1/runs', { datasetId: ds.id, endpointId: ep.id, judgeId: judge.id });
    expect(refused.json().error).toBe('judge_not_authorised');
    await call(app, 'PUT', `/api/v1/datasets/${ds.id}`, { name: 'Handbook', judgeAuthorised: true });
    const run = await finishedRun(ctx, app, { datasetId: ds.id, endpointId: ep.id, judgeId: judge.id });
    expect(run.summary!.answers).toEqual({ judgeName: 'Judge', model: 'example-model', judged: 1, errors: 0, meanScore: 4 });
    expect(run.summary!.retrieval.mrr).toBe(1);
    const html = (await call(app, 'GET', `/api/v1/runs/${run.id}/report?format=html`)).body;
    expect(html).toContain('Answer evaluation (subjective, model-based)');
    expect(html).toContain('example-model');
  });

  it('compares a baseline and a candidate and writes comparison reports', async () => {
    const { app, ctx } = await makeApp();
    const ds = await datasetWithQuestions(app);
    const good = (await call(app, 'POST', '/api/v1/endpoints', fixtureEndpoint([{ ref: 'q-1', response: { retrieved: [{ id: 'travel#approval' }], answer: 'A', citations: [{ id: 'travel#approval' }] } }]))).json();
    const worse = (await call(app, 'POST', '/api/v1/endpoints', fixtureEndpoint([{ ref: 'q-1', response: { retrieved: [{ id: 'x' }, { id: 'travel#approval' }], answer: 'A', citations: [{ id: 'travel#approval' }] } }]))).json();
    const b = await finishedRun(ctx, app, { datasetId: ds.id, endpointId: good.id });
    const c = await finishedRun(ctx, app, { datasetId: ds.id, endpointId: worse.id });
    const cmp: Comparison = (await call(app, 'GET', `/api/v1/comparisons?baseline=${b.id}&candidate=${c.id}`)).json();
    expect(cmp.counts.regressed).toBe(1);
    expect(cmp.questions[0]!.reasons).toContain('rr_down');
    expect(cmp.aggregate.find((m) => m.metric === 'mrr')).toMatchObject({ baseline: 1, candidate: 0.5, delta: -0.5, change: 'regressed' });
    const html = (await call(app, 'GET', `/api/v1/comparisons/report?baseline=${b.id}&candidate=${c.id}&format=html`)).body;
    expect(html).toContain('class="tag regressed">Regression</span>');
    const csv = (await call(app, 'GET', `/api/v1/comparisons/report?baseline=${b.id}&candidate=${c.id}&format=csv&lang=fi`)).body;
    expect(csv.split('\r\n')[0]).toContain(';');
    const other = await datasetWithQuestions(app);
    const d = await finishedRun(ctx, app, { datasetId: other.id, endpointId: good.id });
    expect((await call(app, 'GET', `/api/v1/comparisons?baseline=${b.id}&candidate=${d.id}`)).json().error).toBe('different_datasets');
    expect((await call(app, 'GET', `/api/v1/comparisons?baseline=${b.id}`)).statusCode).toBe(400);
  });

  it('keeps a snapshot of the dataset in the run', async () => {
    const { app, ctx } = await makeApp();
    const ds = await datasetWithQuestions(app);
    const ep = (await call(app, 'POST', '/api/v1/endpoints', fixtureEndpoint([{ ref: 'q-1', response: { retrieved: [], answer: 'x', citations: [] } }]))).json();
    const run = await finishedRun(ctx, app, { datasetId: ds.id, endpointId: ep.id });
    const q = (await call(app, 'GET', `/api/v1/datasets/${ds.id}/questions`)).json().items[0];
    await call(app, 'PUT', `/api/v1/questions/${q.id}`, { ...QUESTION, text: 'Changed text' });
    const results = (await call(app, 'GET', `/api/v1/runs/${run.id}/results`)).json().items;
    expect(results[0].questionText).toBe(QUESTION.text);
    expect((await call(app, 'POST', '/api/v1/runs', { datasetId: (await call(app, 'POST', '/api/v1/datasets', { name: 'Empty' })).json().id, endpointId: ep.id })).json().error).toBe('empty_dataset');
  });
});

describe('demo, export and import', () => {
  it('loads the demo in Finnish and removes it', async () => {
    const { app } = await makeApp();
    const demo = await call(app, 'POST', '/api/v1/demo', { language: 'fi' });
    expect(demo.statusCode).toBe(201);
    const { datasetId, baselineRunId, candidateRunId } = demo.json();
    const ds = (await call(app, 'GET', `/api/v1/datasets/${datasetId}`)).json();
    expect(ds).toMatchObject({ language: 'fi', demo: true, questionCount: 12 });
    expect(ds.name).toContain('Pohjoislahden');
    const runs = (await call(app, 'GET', '/api/v1/runs')).json().items;
    expect(runs.map((r: Run) => r.id)).toEqual([candidateRunId, baselineRunId]);
    expect(runs.every((r: Run) => r.status === 'completed')).toBe(true);
    const cmp: Comparison = (await call(app, 'GET', `/api/v1/comparisons?baseline=${baselineRunId}&candidate=${candidateRunId}`)).json();
    expect(cmp.counts).toMatchObject({ regressed: 5, improved: 3, unchanged: 4 });
    expect((await call(app, 'GET', '/api/v1/export')).json().counts.datasets).toBe(0);
    // Loading again replaces the demo instead of adding a second copy.
    const again = (await call(app, 'POST', '/api/v1/demo', { language: 'en' })).json();
    expect((await call(app, 'GET', '/api/v1/datasets')).json().items.map((d: { id: string }) => d.id)).toEqual([again.datasetId]);
    expect((await call(app, 'DELETE', '/api/v1/demo')).json()).toEqual({ datasets: 1, endpoints: 2 });
    expect((await call(app, 'GET', '/api/v1/runs')).json().items).toEqual([]);
  });

  it('round-trips the whole installation and refuses a non-empty target', async () => {
    const { app, ctx } = await makeApp();
    const ds = await datasetWithQuestions(app, [QUESTION, { ref: 'q-2', text: 'Decline me', kind: 'abstain' }]);
    const ep = (await call(app, 'POST', '/api/v1/endpoints', fixtureEndpoint([{ ref: 'q-1', response: { retrieved: [{ id: 'travel#approval' }], answer: 'A', citations: [] } }]))).json();
    await call(app, 'PUT', `/api/v1/endpoints/${ep.id}/secret`, { secret: 'kept-out-of-exports' });
    await finishedRun(ctx, app, { datasetId: ds.id, endpointId: ep.id, label: 'Exported' });
    const first = (await call(app, 'GET', '/api/v1/export')).json();
    expect(first).toMatchObject({ format: 'rag-quality-studio-export', formatVersion: 1, app: 'rag-quality-studio', users: [] });
    expect(first.counts).toEqual({ datasets: 1, questions: 2, endpoints: 1, judges: 0, runs: 1, results: 2, criteria: 0, baselines: 0 });
    expect(JSON.stringify(first)).not.toContain('kept-out-of-exports');

    const { app: target } = await makeApp();
    expect((await call(target, 'POST', '/api/v1/import', { ...first, formatVersion: 2 })).json().error).toBe('unsupported_format');
    expect((await call(target, 'POST', '/api/v1/import', { ...first, data: { ...first.data, runs: [{ ...first.data.runs[0], datasetId: 'missing' }] } })).statusCode).toBe(400);
    const res = await call(target, 'POST', '/api/v1/import', first);
    expect(res.statusCode, res.body).toBe(200);
    const second = (await call(target, 'GET', '/api/v1/export')).json();
    const { exportedAt: _a, ...a } = first;
    const { exportedAt: _b, ...b } = second;
    expect(b).toEqual(a);
    expect((await call(target, 'GET', `/api/v1/endpoints/${ep.id}`)).json().hasSecret).toBe(false);
    expect((await call(target, 'POST', '/api/v1/import', first)).json().error).toBe('not_empty');
  });
});

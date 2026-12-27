import { afterEach, describe, expect, it } from 'vitest';
import { addressWithoutKeys } from '../src/domain/address.ts';
import type { AuditEntry, ProgramToken, TokenRole } from '../src/domain/types.ts';
import { redact } from '../src/security/redact.ts';
import { call, fixtureEndpoint, makeApp, QUESTION, signedIn } from './helpers.ts';

type World = Awaited<ReturnType<typeof makeApp>>;
type Method = Parameters<typeof call>[1];
const DAY = 86_400_000;

/** A program with a token of its own. It sends only the token: no cookie and no CSRF header. */
async function program(w: World, role: TokenRole, name = `${role} program`, days?: number) {
  const { program: p, token } = w.ctx.tokens.create({ name, role, days: days ?? 90 });
  return { ...p, token, ...withToken(w, token) };
}
const withToken = (w: World, token: string) => ({
  send: (method: Method, path: string, payload?: unknown, headers: Record<string, string> = {}) =>
    w.app.inject({
      method,
      url: `/api/v1${path}`,
      headers: { host: '127.0.0.1:3312', authorization: `Bearer ${token}`, ...(payload === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      ...(payload === undefined ? {} : { payload: JSON.stringify(payload) }),
    }),
});
const log = (w: World): AuditEntry[] => w.ctx.audit.list(200).items;

/** An installation with an administrator, a dataset of one question and an endpoint. */
async function world(config = {}, deps = {}) {
  const w = await makeApp(config, deps);
  const admin = signedIn(w.app, w.ctx, 'admin', 'Aino');
  const dataset = (await admin.call('POST', '/api/v1/datasets', { name: 'Handbook' })).json();
  await admin.call('POST', `/api/v1/datasets/${dataset.id}/questions`, QUESTION);
  const endpoint = (await admin.call('POST', '/api/v1/endpoints', fixtureEndpoint([{ ref: 'q-1', response: { retrieved: [{ id: 'travel#approval' }], answer: 'Two days.', citations: [] } }]))).json();
  return { w, admin, dataset, endpoint, run: { datasetId: dataset.id as string, endpointId: endpoint.id as string, label: 'nightly' } };
}

describe('tokens of programs', () => {
  it('are made by an administrator, shown once and stored as a hash', async () => {
    const now = Date.parse('2026-12-27T10:00:00Z');
    const { w, admin } = await world({}, { now: () => new Date(now) });
    const res = await admin.call('POST', '/api/v1/tokens', { name: 'Nightly workflow', role: 'operator' });
    expect(res.statusCode, res.body).toBe(201);
    const { token, ...made } = res.json() as ProgramToken & { token: string };
    expect(token).toMatch(/^rqs_[A-Za-z0-9_-]{43}$/);
    expect(made).toEqual({
      id: made.id,
      name: 'Nightly workflow',
      role: 'operator',
      createdAt: '2026-12-27T10:00:00.000Z',
      expiresAt: new Date(now + 90 * DAY).toISOString(),
      expired: false,
      lastUsedAt: null,
    });
    const list = await admin.call('GET', '/api/v1/tokens');
    expect(list.json().items).toEqual([made]);
    const stored = JSON.stringify(w.ctx.store.db.prepare('SELECT * FROM program_tokens').all()) + JSON.stringify(log(w));
    expect(stored).not.toContain(token);
    expect(log(w)[0]).toMatchObject({ actorName: 'Aino', action: 'token.created', targetId: made.id, targetName: 'Nightly workflow', details: { role: 'operator', days: 90 } });
  });

  it('never have the rights of an administrator, and last at most a year', async () => {
    const { admin } = await world();
    const make = (change: object) => admin.call('POST', '/api/v1/tokens', { name: 'X', role: 'viewer', ...change });
    expect((await make({ role: 'admin' })).statusCode).toBe(400);
    expect((await make({ role: undefined })).statusCode).toBe(400);
    expect((await make({ name: ' ' })).statusCode).toBe(400);
    for (const days of [0, 366, 1.5, '30']) expect((await make({ days })).statusCode, String(days)).toBe(400);
    expect((await make({ days: 365 })).statusCode).toBe(201);
  });

  it('are listed for auditors, and made and revoked only by administrators', async () => {
    const { w, admin } = await world();
    const p = await program(w, 'viewer');
    for (const role of ['viewer', 'operator', 'auditor'] as const) {
      const person = signedIn(w.app, w.ctx, role);
      expect((await person.call('GET', '/api/v1/tokens')).statusCode, role).toBe(role === 'auditor' ? 200 : 403);
      expect((await person.call('POST', '/api/v1/tokens', { name: 'X', role: 'viewer' })).statusCode, role).toBe(403);
      expect((await person.call('DELETE', `/api/v1/tokens/${p.id}`)).statusCode, role).toBe(403);
    }
    expect((await admin.call('DELETE', '/api/v1/tokens/other')).statusCode).toBe(404);
  });

  it('tell who they are, and when they were used, to the nearest minute', async () => {
    let now = Date.parse('2026-12-27T10:00:00Z');
    const { w } = await world({}, { now: () => new Date(now) });
    const p = await program(w, 'operator', 'Nightly');
    expect((await p.send('GET', '/info')).json()).toMatchObject({
      authenticated: true,
      person: null,
      program: { id: p.id, name: 'Nightly', role: 'operator', expiresAt: p.expiresAt },
      permissions: ['read', 'work'],
    });
    const used = () => w.ctx.tokens.get(p.id).lastUsedAt;
    expect(used()).toBe('2026-12-27T10:00:00.000Z');
    now += 59_000;
    await p.send('GET', '/info');
    expect(used()).toBe('2026-12-27T10:00:00.000Z');
    now += 1_000;
    await p.send('GET', '/info');
    expect(used()).toBe('2026-12-27T10:01:00.000Z');
  });

  it('are actors of their own in the audit log', async () => {
    const { w } = await world();
    const p = await program(w, 'operator', 'Nightly');
    await p.send('POST', '/datasets', { name: 'By a program' });
    expect(log(w)[0]).toMatchObject({ actorKind: 'program', actorId: p.id, actorName: 'Nightly', action: 'dataset.created' });
  });

  it('own what they made: a person cannot delete it, and they cannot delete the work of a person or of another program', async () => {
    const { w, run } = await world();
    const person = signedIn(w.app, w.ctx, 'operator', 'Onni');
    const [one, two] = [await program(w, 'operator', 'One'), await program(w, 'operator', 'Two')];
    const make = async (send: (m: Method, p: string, b: unknown) => Promise<{ json(): { id: string; createdBy: string } }>) => {
      const dataset = (await send('POST', '/datasets', { name: 'D' })).json();
      const started = (await send('POST', '/runs', run)).json();
      await w.ctx.runner.wait(started.id);
      return [`/datasets/${dataset.id}`, `/runs/${started.id}`];
    };
    const byPerson = await make((m, p, b) => person.call(m, `/api/v1${p}`, b));
    const byOne = await make(one.send);
    for (const path of byPerson) expect((await one.send('DELETE', path)).json().error, path).toBe('not_own_work');
    for (const path of byOne) {
      expect((await person.call('DELETE', `/api/v1${path}`)).json().error, path).toBe('not_own_work');
      expect((await two.send('DELETE', path)).json().error, path).toBe('not_own_work');
      expect((await one.send('DELETE', path)).statusCode, path).toBe(204);
    }
  });

  it('cannot manage tokens, people or passwords, or become a session', async () => {
    const adminToken = 'a-long-admin-token-for-tests';
    const { w, admin } = await world({ adminToken });
    for (const role of ['viewer', 'auditor', 'operator'] as const) {
      const p = await program(w, role);
      expect((await p.send('POST', '/tokens', { name: 'X', role: 'viewer' })).statusCode).toBe(403);
      expect((await p.send('DELETE', `/tokens/${p.id}`)).statusCode).toBe(403);
      expect((await p.send('POST', '/people', { name: 'X', email: 'x@example.com', role: 'viewer', password: 'a long password' })).statusCode).toBe(403);
      expect((await p.send('PUT', `/people/${admin.person.id}/password`, { password: 'a long password' })).statusCode).toBe(403);
      expect((await p.send('PUT', '/me/password', { current: 'x', password: 'a long password' })).json().error).toBe('people_only');
      expect((await call(w.app, 'POST', '/api/v1/session', { token: p.token })).headers['set-cookie']).toBeUndefined();
      expect((await call(w.app, 'GET', '/api/v1/datasets', undefined, { cookie: `rqs_session=${p.token}` })).statusCode).toBe(401);
    }
    // Also not on the sign-in page before the first person, where the administrator token works.
    const empty = await makeApp({ adminToken });
    const p = await program(empty, 'operator');
    expect((await call(empty.app, 'POST', '/api/v1/session', { token: p.token })).json().error).toBe('wrong_token');
  });

  it('work beside single sign-on without passwords', async () => {
    const { w } = await world({ localLogin: false });
    expect((await (await program(w, 'viewer')).send('GET', '/datasets')).statusCode).toBe(200);
  });
});

describe('a token that is not valid', () => {
  const refused = async (w: World, token: string, headers = {}) => {
    const { send } = withToken(w, token);
    expect((await send('GET', '/datasets', undefined, headers)).statusCode).toBe(401);
    // Also without the CSRF header the answer tells about the token.
    expect((await send('POST', '/datasets', { name: 'X' }, headers)).json().error).toBe('unauthorized');
    expect((await send('GET', '/info', undefined, headers)).json()).toMatchObject({ authenticated: false, permissions: [], program: null });
  };

  it('is refused when it has expired or has been revoked, at once', async () => {
    let now = Date.parse('2026-12-27T10:00:00Z');
    const { w } = await world({}, { now: () => new Date(now) });
    const p = await program(w, 'operator', 'Short', 1);
    const q = await program(w, 'operator', 'Long', 30);
    now += DAY - 1;
    expect((await p.send('GET', '/datasets')).statusCode).toBe(200);
    now += 1;
    await refused(w, p.token);
    expect(w.ctx.tokens.get(p.id).expired).toBe(true);
    expect((await q.send('GET', '/datasets')).statusCode).toBe(200);
    // The session of a day ago has ended.
    const admin = signedIn(w.app, w.ctx, 'admin', 'Oona');
    expect((await admin.call('DELETE', `/api/v1/tokens/${q.id}`)).statusCode).toBe(204);
    await refused(w, q.token);
    expect(log(w)[0]).toMatchObject({ action: 'token.revoked', targetName: 'Long' });
  });

  it('does not fall back to a session or to an installation where nobody signs in', async () => {
    const { w, admin } = await world();
    await refused(w, 'rqs_wrong', { cookie: admin.cookie });

    const open = await makeApp();
    expect((await call(open.app, 'GET', '/api/v1/datasets')).statusCode).toBe(200);
    for (const token of ['rqs_wrong', 'something else', '']) await refused(open, token);
    // One that is valid has its own rights there, and no more.
    const viewer = await program(open, 'viewer');
    expect((await viewer.send('GET', '/datasets')).statusCode).toBe(200);
    expect((await viewer.send('POST', '/datasets', { name: 'X' })).statusCode).toBe(403);
    // Another kind of authorization is for the proxy in front, not for the application.
    expect((await call(open.app, 'GET', '/api/v1/datasets', undefined, { authorization: 'Basic eDp5' })).statusCode).toBe(200);
  });

  it('cannot be made ready while nobody signs in, but can with the administrator token', async () => {
    const open = await makeApp();
    expect((await call(open.app, 'POST', '/api/v1/tokens', { name: 'X', role: 'operator' })).json().error).toBe('setup_required');
    const adminToken = 'a-long-admin-token-for-tests';
    const w = await makeApp({ adminToken });
    const made = await withToken(w, adminToken).send('POST', '/tokens', { name: 'X', role: 'operator' });
    expect(made.statusCode).toBe(201);
    expect((await withToken(w, made.json().token).send('GET', '/datasets')).statusCode).toBe(200);
  });
});

describe('Idempotency-Key', () => {
  const KEY = { 'idempotency-key': 'workflow-7/step-3' };
  let done: Promise<unknown>[] = [];
  afterEach(() => Promise.all(done).then(() => (done = [])));

  it('starts one run for one key and tells the same run again', async () => {
    const { w, run } = await world();
    const p = await program(w, 'operator');
    const first = await p.send('POST', '/runs', run, KEY);
    expect(first.statusCode, first.body).toBe(202);
    const { id } = first.json();
    const again = await p.send('POST', '/runs', run, KEY);
    expect([again.statusCode, again.json().id, again.headers.location]).toEqual([200, id, `/api/v1/runs/${id}`]);
    await w.ctx.runner.wait(id);
    // Also after it has finished, with the defaults written out, and after its endpoint is gone.
    const later = await p.send('POST', '/runs', { ...run, kValues: first.json().kValues, concurrency: first.json().concurrency }, KEY);
    expect(later.json()).toMatchObject({ id, status: 'completed' });
    w.ctx.store.deleteEndpoint(run.endpointId);
    expect((await p.send('POST', '/runs', run, KEY)).json().id).toBe(id);
    expect(w.ctx.store.allRuns()).toHaveLength(1);
    expect(log(w).filter((e) => e.action === 'run.started')).toHaveLength(1);
  });

  it('is refused with another content, and belongs to its maker', async () => {
    const { w, admin, run } = await world();
    const [one, two] = [await program(w, 'operator', 'One'), await program(w, 'operator', 'Two')];
    const { id } = (await one.send('POST', '/runs', run, KEY)).json();
    const other = await one.send('POST', '/runs', { ...run, label: 'other' }, KEY);
    expect([other.statusCode, other.json().error]).toEqual([409, 'idempotency_key_reused']);
    const others = [(await two.send('POST', '/runs', run, KEY)).json().id, (await admin.call('POST', '/api/v1/runs', run, KEY)).json().id];
    expect(new Set([id, ...others]).size).toBe(3);
    // Without a key every request starts a run.
    const free = [(await one.send('POST', '/runs', run)).json().id, (await one.send('POST', '/runs', run)).json().id];
    expect(free[0]).not.toBe(free[1]);
    done = [id, ...others, ...free].map((r) => w.ctx.runner.wait(r));
  });

  it('is forgotten with the run, and not kept by a request that failed', async () => {
    const { w, run } = await world();
    const p = await program(w, 'operator');
    expect((await p.send('POST', '/runs', { ...run, endpointId: 'other' }, KEY)).statusCode).toBe(400);
    const { id } = (await p.send('POST', '/runs', run, KEY)).json();
    await w.ctx.runner.wait(id);
    expect((await p.send('DELETE', `/runs/${id}`)).statusCode).toBe(204);
    const next = await p.send('POST', '/runs', run, KEY);
    expect([next.statusCode, next.json().id === id]).toEqual([202, false]);
    done = [w.ctx.runner.wait(next.json().id)];
  });

  it('has 1 to 200 visible characters', async () => {
    const { w, run } = await world();
    const p = await program(w, 'operator');
    for (const key of ['', 'a b', 'ä', 'x'.repeat(201)]) {
      const res = await p.send('POST', '/runs', run, { 'idempotency-key': key });
      expect([res.statusCode, res.json().issues[0].path], key).toEqual([400, 'Idempotency-Key']);
    }
    const res = await p.send('POST', '/runs', run, { 'idempotency-key': 'x'.repeat(200) });
    expect(res.statusCode).toBe(202);
    done = [w.ctx.runner.wait(res.json().id)];
  });
});

describe('an address or a header that may hold a key', () => {
  it('is cut before the query string and without the user part', () => {
    expect(addressWithoutKeys('https://rag.example.com/v1/search?key=abc&x=/@y#z')).toBe('https://rag.example.com/v1/search');
    expect(addressWithoutKeys('https://user:pass@rag.example.com:8443/{{question}}/a@b')).toBe('https://rag.example.com:8443/{{question}}/a@b');
    expect(addressWithoutKeys('http://127.0.0.1:9')).toBe('http://127.0.0.1:9');
  });

  it('is shown as a whole only to administrators', async () => {
    const { w, admin, dataset } = await world({ allowPrivateNetworks: true, judgeEnabled: true });
    const url = 'http://127.0.0.1:9/search?api-key=0123456789';
    const endpoint = (await admin.call('POST', '/api/v1/endpoints', { name: 'REST', adapter: 'rest', settings: { rest: { url, headers: { 'X-Tenant': 'north-0123456789', 'X-Empty': '' } } } })).json();
    expect(endpoint.settings.rest).toMatchObject({ url, headers: { 'X-Tenant': 'north-0123456789', 'X-Empty': '' } });
    const judge = (await admin.call('POST', '/api/v1/judges', { name: 'Model', url, model: 'm' })).json();
    const { id } = (await admin.call('POST', '/api/v1/runs', { datasetId: dataset.id, endpointId: endpoint.id })).json();
    await w.ctx.runner.wait(id);

    const paths = ['/endpoints', `/endpoints/${endpoint.id}`, '/judges', `/judges/${judge.id}`, '/runs', `/runs/${id}`, `/runs/${id}/results`, `/runs/${id}/report`, `/runs/${id}/report?format=html`, `/runs/${id}/report?format=csv`];
    for (const role of ['viewer', 'auditor', 'operator'] as const) {
      const [person, p] = [signedIn(w.app, w.ctx, role), await program(w, role)];
      for (const path of paths) {
        for (const res of [await person.call('GET', `/api/v1${path}`), await p.send('GET', path)]) {
          expect(res.statusCode, `${role} ${path}`).toBe(200);
          expect(res.body, `${role} ${path}`).not.toContain('0123456789');
        }
      }
      const cut = { url: 'http://127.0.0.1:9/search', headers: { 'X-Tenant': '•••', 'X-Empty': '•••' } };
      expect((await p.send('GET', `/endpoints/${endpoint.id}`)).json().settings.rest).toMatchObject(cut);
      expect((await p.send('GET', `/runs/${id}`)).json().endpoint.settings.rest).toMatchObject(cut);
      expect((await p.send('GET', `/runs/${id}/report`)).json().run.endpoint.settings.rest).toMatchObject(cut);
    }
    const started = await signedIn(w.app, w.ctx, 'operator', 'Onni').call('POST', '/api/v1/runs', { datasetId: dataset.id, endpointId: endpoint.id });
    expect(started.body).not.toContain('0123456789');
    await w.ctx.runner.wait(started.json().id);
    // Administrators change these, so they see them. A report is meant for others, so it never has them.
    for (const path of ['/endpoints', '/judges', `/runs/${id}`]) expect((await admin.call('GET', `/api/v1${path}`)).body, path).toContain('api-key=0123456789');
    for (const path of ['/endpoints', `/endpoints/${endpoint.id}`, `/runs/${id}`, '/export']) expect((await admin.call('GET', `/api/v1${path}`)).body, path).toContain('north-0123456789');
    expect((await admin.call('GET', `/api/v1/runs/${id}/report`)).body).not.toContain('0123456789');
  });

  it('is never replaced by the mark that stands for it', async () => {
    const { admin } = await world();
    const settings = (headers: object) => ({ name: 'REST', adapter: 'rest', settings: { rest: { url: 'https://rag.example.com', headers } } });
    const endpoint = (await admin.call('POST', '/api/v1/endpoints', settings({ 'X-Tenant': 'north' }))).json();
    for (const value of ['•••', ' ••• ']) {
      const refused = [await admin.call('PUT', `/api/v1/endpoints/${endpoint.id}`, settings({ 'X-Tenant': value })), await admin.call('POST', '/api/v1/endpoints', settings({ 'X-Tenant': value }))];
      for (const res of refused) expect([res.statusCode, res.json().issues[0].path]).toEqual([400, 'settings.rest.headers']);
    }
    expect((await admin.call('GET', `/api/v1/endpoints/${endpoint.id}`)).json().settings.rest.headers).toEqual({ 'X-Tenant': 'north' });
  });

  it('and a token of this application are cut from messages', () => {
    expect(redact('refused rqs_abcdefghijklmnop here')).toBe('refused [redacted] here');
  });
});

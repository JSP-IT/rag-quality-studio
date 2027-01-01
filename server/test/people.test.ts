import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { REQUESTS_PER_MINUTE } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { openDatabase } from '../src/db/database.ts';
import { MIGRATIONS } from '../src/db/migrations.ts';
import { can, ROLES, type Permission, type Role } from '../src/domain/roles.ts';
import type { AuditEntry, TokenRole } from '../src/domain/types.ts';
import { verifyPassword } from '../src/security/password.ts';
import { People } from '../src/services/people.ts';
import { call, fixtureEndpoint, makeApp, QUESTION, signedIn } from './helpers.ts';

const CODE = 'setup-code-for-tests';
const PASSWORD = 'a long password';
const FIRST = { code: CODE, name: 'Aino Admin', email: 'Aino@Example.com', password: PASSWORD };
const cookieOf = (res: { headers: Record<string, unknown> }) => String(res.headers['set-cookie']).split(';')[0]!;
type World = Awaited<ReturnType<typeof makeApp>>;
const log = async (w: World, headers: Record<string, string>): Promise<AuditEntry[]> => (await call(w.app, 'GET', '/api/v1/audit?limit=200', undefined, headers)).json().items;

describe('the first administrator', () => {
  it('starts the signing in of an installation that was open', async () => {
    const w = await makeApp();
    expect(w.ctx.setupCode).toMatch(/^[\w-]{12}$/);
    await call(w.app, 'POST', '/api/v1/datasets', { name: 'Made while open' });
    const add = { name: 'X', email: 'x@example.com', role: 'viewer', password: PASSWORD };
    expect((await call(w.app, 'POST', '/api/v1/people', add)).json().error).toBe('setup_required');
    expect((await call(w.app, 'POST', '/api/v1/setup', FIRST)).json().error).toBe('setup_code');
    expect((await call(w.app, 'POST', '/api/v1/setup', { ...FIRST, code: w.ctx.setupCode, password: 'short' })).statusCode).toBe(400);

    const made = await call(w.app, 'POST', '/api/v1/setup', { ...FIRST, code: w.ctx.setupCode });
    expect(made.statusCode, made.body).toBe(201);
    expect(made.json()).toMatchObject({ email: 'aino@example.com', role: 'admin', closed: false });
    const cookie = cookieOf(made);
    expect((await call(w.app, 'GET', '/api/v1/info')).json()).toMatchObject({ authRequired: true, authenticated: false, signIn: 'password', person: null, permissions: [] });
    expect((await call(w.app, 'GET', '/api/v1/datasets')).statusCode).toBe(401);
    // What was there before is still there.
    expect((await call(w.app, 'GET', '/api/v1/datasets', undefined, { cookie })).json().items[0]).toMatchObject({ name: 'Made while open', createdBy: null });
    expect((await call(w.app, 'POST', '/api/v1/setup', { ...FIRST, code: w.ctx.setupCode })).json().error).toBe('already_set_up');
    const actions = (await log(w, { cookie })).map((e) => [e.actorKind, e.action]);
    expect(actions).toEqual([['open', 'person.created'], ['open', 'setup.failed'], ['open', 'dataset.created']]);
  });

  it('is needed at once when the code was given beforehand', async () => {
    const w = await makeApp({ setupCode: CODE });
    expect((await call(w.app, 'GET', '/api/v1/info')).json()).toMatchObject({ authRequired: true, authenticated: false, signIn: 'setup' });
    expect((await call(w.app, 'GET', '/api/v1/datasets')).statusCode).toBe(401);
    expect((await call(w.app, 'POST', '/api/v1/setup', FIRST)).statusCode).toBe(201);
    const signIn = await call(w.app, 'POST', '/api/v1/session', { email: 'AINO@example.com', password: PASSWORD });
    expect(signIn.statusCode).toBe(204);
    expect((await call(w.app, 'GET', '/api/v1/info', undefined, { cookie: cookieOf(signIn) })).json()).toMatchObject({ authenticated: true, person: { name: 'Aino Admin', role: 'admin' } });
  });

  it('can be made with the administrator token, which afterwards works only for programs', async () => {
    const token = 'a-long-admin-token-for-tests';
    const w = await makeApp({ adminToken: token });
    expect(w.ctx.setupCode).toBeNull();
    expect((await call(w.app, 'POST', '/api/v1/setup', { ...FIRST, code: '' })).json().error).toBe('setup_code');
    const byToken = cookieOf(await call(w.app, 'POST', '/api/v1/session', { token }));
    expect((await call(w.app, 'GET', '/api/v1/info', undefined, { cookie: byToken })).json()).toMatchObject({ authenticated: true, person: null, permissions: ['read', 'work', 'audit', 'admin'] });
    expect((await call(w.app, 'POST', '/api/v1/setup', { ...FIRST, code: '' }, { cookie: byToken })).statusCode).toBe(201);

    expect((await call(w.app, 'GET', '/api/v1/datasets', undefined, { cookie: byToken })).statusCode).toBe(401);
    expect((await call(w.app, 'POST', '/api/v1/session', { token })).json().error).toBe('token_for_programs');
    const bearer = { authorization: `Bearer ${token}` };
    expect((await call(w.app, 'POST', '/api/v1/people', { name: 'V', email: 'v@example.com', role: 'viewer', password: PASSWORD }, bearer)).statusCode).toBe(201);
    expect((await call(w.app, 'PUT', '/api/v1/me/password', { current: 'x', password: PASSWORD }, bearer)).json().error).toBe('people_only');
    expect((await log(w, bearer))[0]).toMatchObject({ actorKind: 'token', action: 'person.created', targetName: 'V', details: { role: 'viewer' } });
  });
});

describe('signing in', () => {
  it('tells nothing about which accounts exist, and stops after ten wrong passwords', async () => {
    let now = Date.parse('2026-12-27T10:00:00Z');
    const w = await makeApp({ setupCode: CODE }, { now: () => new Date(now) });
    const admin = { cookie: cookieOf(await call(w.app, 'POST', '/api/v1/setup', FIRST)) };
    const wrong = (email: string) => call(w.app, 'POST', '/api/v1/session', { email, password: 'wrong password' });
    const [known, unknown] = [await wrong('aino@example.com'), await wrong('nobody@example.com')];
    expect(known.statusCode).toBe(401);
    expect(known.json()).toEqual(unknown.json());
    // The typed address of an unknown person is not kept: it may be a password in the wrong field.
    expect((await log(w, admin)).slice(0, 2)).toMatchObject([{ action: 'sign_in.failed', targetName: '' }, { action: 'sign_in.failed', targetName: 'Aino Admin' }]);
    expect(JSON.stringify(await log(w, admin))).not.toContain('nobody@');

    for (let i = 0; i < 7; i++) await wrong('aino@example.com');
    // 9 wrong ones and one more; the general limit of ten requests a minute has its own clock.
    const last = await wrong('aino@example.com');
    expect([401, 429]).toContain(last.statusCode);
    expect((await call(w.app, 'POST', '/api/v1/session', { email: 'aino@example.com', password: PASSWORD })).statusCode).toBe(429);
    now += 13 * 3600_000;
    expect((await call(w.app, 'GET', '/api/v1/people', undefined, admin)).statusCode).toBe(401);
  });

  it('counts the attempts of the person behind the proxy, and only the address that the proxy saw', async () => {
    const attempt = (app: World['app'], forwarded: string) => call(app, 'POST', '/api/v1/setup', { ...FIRST, code: 'wrong' }, { 'x-forwarded-for': forwarded });
    const proxied = await makeApp({ setupCode: CODE, trustProxy: true });
    // The client may write anything before what the proxy adds.
    for (let i = 0; i < 10; i++) expect((await attempt(proxied.app, `10.0.0.${i}, 203.0.113.5`)).json().error).toBe('setup_code');
    expect((await attempt(proxied.app, '10.0.0.99, 203.0.113.5')).statusCode).toBe(429);
    expect((await attempt(proxied.app, '203.0.113.5, 198.51.100.7')).json().error).toBe('setup_code');
    expect(proxied.ctx.audit.list(1).items[0]!.address).toBe('198.51.100.7');

    const direct = await makeApp({ setupCode: CODE });
    for (let i = 0; i < 10; i++) await attempt(direct.app, `203.0.113.${i}`);
    expect((await attempt(direct.app, '203.0.113.200')).statusCode).toBe(429);
    expect(direct.ctx.audit.list(1).items[0]!.address).toBe('127.0.0.1');
  });

  it('stops an address that tries tokens without end, and only that address', async () => {
    const w = await makeApp({ adminToken: 'a-long-administrator-token', trustProxy: true });
    const from = (address: string, token: string) =>
      call(w.app, 'GET', '/api/v1/datasets', undefined, { authorization: `Bearer ${token}`, 'x-forwarded-for': address });
    for (let i = 0; i < REQUESTS_PER_MINUTE; i++) if ((await from('203.0.113.5', `guess-${i}`)).statusCode !== 401) throw new Error(`Request ${i} was not refused`);
    expect((await from('203.0.113.5', 'a-long-administrator-token')).statusCode).toBe(429);
    expect((await from('198.51.100.7', 'a-long-administrator-token')).statusCode).toBe(200);
    expect((await w.app.inject({ url: '/healthz', headers: { 'x-forwarded-for': '203.0.113.5' } })).statusCode).toBe(200);
  });

  it('changes the own password and ends the other sessions', async () => {
    const w = await makeApp({ setupCode: CODE });
    const first = { cookie: cookieOf(await call(w.app, 'POST', '/api/v1/setup', FIRST)) };
    const second = { cookie: cookieOf(await call(w.app, 'POST', '/api/v1/session', { email: FIRST.email, password: PASSWORD })) };
    expect((await call(w.app, 'PUT', '/api/v1/me/password', { current: 'wrong password', password: 'another long one' }, first)).json().error).toBe('current_password');
    expect((await call(w.app, 'PUT', '/api/v1/me/password', { current: PASSWORD, password: 'another long one' }, first)).statusCode).toBe(204);
    expect((await call(w.app, 'GET', '/api/v1/datasets', undefined, first)).statusCode).toBe(200);
    expect((await call(w.app, 'GET', '/api/v1/datasets', undefined, second)).statusCode).toBe(401);
    expect((await call(w.app, 'POST', '/api/v1/session', { email: FIRST.email, password: PASSWORD })).statusCode).toBe(401);
    await call(w.app, 'DELETE', '/api/v1/session', undefined, first);
    expect((await call(w.app, 'GET', '/api/v1/datasets', undefined, first)).statusCode).toBe(401);
  });
});

describe('people', () => {
  it('get new levels and closed accounts at once, and one administrator always stays', async () => {
    const w = await makeApp();
    const admin = signedIn(w.app, w.ctx, 'admin', 'Aino');
    const other = signedIn(w.app, w.ctx, 'viewer', 'Onni');
    const put = (p: typeof other, change: object, version?: number) =>
      admin.call('PUT', `/api/v1/people/${p.person.id}`, { name: p.person.name, email: p.person.email, role: p.person.role, ...change }, version ? { 'if-match': `"${version}"` } : {});
    expect((await other.call('POST', '/api/v1/datasets', { name: 'X' })).json().error).toBe('not_allowed');
    expect((await put(other, { role: 'operator' }, 1)).json()).toMatchObject({ role: 'operator', version: 2 });
    expect((await put(other, { role: 'admin' }, 1)).statusCode).toBe(412);
    expect((await other.call('POST', '/api/v1/datasets', { name: 'X' })).statusCode).toBe(201);
    expect((await put(other, { email: admin.person.email })).json().error).toBe('email_in_use');

    expect((await put(admin, { role: 'viewer' })).json().error).toBe('last_admin');
    expect((await put(admin, { closed: true })).json().error).toBe('last_admin');
    expect((await put(other, { closed: true })).json().closed).toBe(true);
    expect((await other.call('GET', '/api/v1/datasets')).statusCode).toBe(401);
    // Opening the account again does not bring the old session back.
    expect((await put(other, { closed: false })).json().closed).toBe(false);
    expect((await other.call('GET', '/api/v1/datasets')).statusCode).toBe(401);
    expect((await log(w, { cookie: admin.cookie })).filter((e) => e.action.startsWith('person')).map((e) => [e.action, e.details])).toEqual([
      ['person.opened', {}],
      ['person.closed', { from: 'operator', to: 'viewer' }],
      ['person.changed', { from: 'viewer', to: 'operator' }],
    ]);
  });

  it('never see a password or its hash', async () => {
    const w = await makeApp();
    const admin = signedIn(w.app, w.ctx, 'admin');
    const made = await admin.call('POST', '/api/v1/people', { name: 'Veera', email: 'veera@example.com', role: 'viewer', password: PASSWORD });
    expect(made.statusCode).toBe(201);
    expect((await admin.call('PUT', `/api/v1/people/${made.json().id}/password`, { password: 'another long one' })).statusCode).toBe(204);
    expect(await verifyPassword('another long one', w.ctx.people.passwordHash(made.json().id))).toBe(true);
    for (const url of ['/api/v1/people', `/api/v1/people/${made.json().id}`, '/api/v1/audit', '/api/v1/export', '/api/v1/settings']) {
      const { body } = await admin.call('GET', url);
      expect(body, url).not.toMatch(/scrypt|long password|another long|passwordHash/);
    }
  });
});

describe('who may do what', () => {
  const allowed: Record<string, Permission | 'public' | 'signedIn'> = {
    'GET /api/v1/openapi.json': 'public', 'GET /api/v1/info': 'public', 'POST /api/v1/setup': 'public', 'POST /api/v1/session': 'public', 'DELETE /api/v1/session': 'public',
    'PUT /api/v1/me/password': 'signedIn',
    'GET /api/v1/people': 'audit', 'GET /api/v1/people/:id': 'audit', 'GET /api/v1/audit': 'audit', 'GET /api/v1/settings': 'audit',
    'POST /api/v1/people': 'admin', 'PUT /api/v1/people/:id': 'admin', 'PUT /api/v1/people/:id/password': 'admin',
    'GET /api/v1/tokens': 'audit', 'POST /api/v1/tokens': 'admin', 'DELETE /api/v1/tokens/:id': 'admin',
    'GET /api/v1/datasets': 'read', 'GET /api/v1/datasets/:id': 'read', 'GET /api/v1/datasets/:id/export': 'read', 'GET /api/v1/datasets/:id/questions': 'read', 'GET /api/v1/questions/:id': 'read',
    'POST /api/v1/datasets': 'work', 'POST /api/v1/datasets/import': 'work', 'PUT /api/v1/datasets/:id': 'work', 'DELETE /api/v1/datasets/:id': 'work',
    'POST /api/v1/datasets/:id/questions': 'work', 'POST /api/v1/datasets/:id/questions/import': 'work', 'PUT /api/v1/questions/:id': 'work', 'DELETE /api/v1/questions/:id': 'work',
    'GET /api/v1/endpoints': 'read', 'GET /api/v1/endpoints/:id': 'read',
    'POST /api/v1/endpoints': 'admin', 'PUT /api/v1/endpoints/:id': 'admin', 'DELETE /api/v1/endpoints/:id': 'admin', 'PUT /api/v1/endpoints/:id/secret': 'admin', 'DELETE /api/v1/endpoints/:id/secret': 'admin', 'POST /api/v1/endpoints/:id/test': 'admin',
    'GET /api/v1/judges': 'read', 'GET /api/v1/judges/:id': 'read',
    'POST /api/v1/judges': 'admin', 'PUT /api/v1/judges/:id': 'admin', 'DELETE /api/v1/judges/:id': 'admin', 'PUT /api/v1/judges/:id/secret': 'admin', 'DELETE /api/v1/judges/:id/secret': 'admin',
    'GET /api/v1/runs': 'read', 'GET /api/v1/runs/:id': 'read', 'GET /api/v1/runs/:id/results': 'read', 'GET /api/v1/runs/:id/report': 'read', 'GET /api/v1/comparisons': 'read', 'GET /api/v1/comparisons/report': 'read',
    'POST /api/v1/runs': 'work', 'DELETE /api/v1/runs/:id': 'work', 'POST /api/v1/runs/:id/cancel': 'work',
    'GET /api/v1/runs/:id/verdict': 'read', 'POST /api/v1/runs/:id/verdict': 'work', 'PUT /api/v1/runs/:id/acceptance': 'work', 'DELETE /api/v1/runs/:id/acceptance': 'work',
    'GET /api/v1/datasets/:id/criteria/:endpointId': 'read', 'PUT /api/v1/datasets/:id/criteria/:endpointId': 'work',
    'GET /api/v1/summary': 'read', 'GET /api/v1/baselines': 'read', 'POST /api/v1/baselines': 'work', 'DELETE /api/v1/baselines/:id': 'work',
    'POST /api/v1/demo': 'admin', 'DELETE /api/v1/demo': 'admin', 'GET /api/v1/export': 'admin', 'POST /api/v1/import': 'admin',
  };
  const real = (w: World) => w.routes.filter((r) => r.method !== 'HEAD' && !r.url.includes('*'));
  const send = (w: World, r: { method: string; url: string }, headers: Record<string, string>) =>
    call(w.app, r.method as 'GET', r.url.replace(':id', 'none'), r.method === 'GET' || r.method === 'DELETE' ? undefined : {}, headers);

  it('is written here for every endpoint, so that a new one is thought about', async () => {
    const w = await makeApp();
    expect(Object.fromEntries(real(w).map((r) => [`${r.method} ${r.url}`, r.access]))).toEqual(allowed);
    expect(() => w.app.get('/api/v1/forgotten', async () => 'x')).toThrow(/already listening|does not say who may use it/);
  });

  it('needs signing in for everything that is not public', async () => {
    const w = await makeApp({ setupCode: CODE });
    for (const r of real(w)) {
      const res = await send(w, r, {});
      if (r.access === 'public') expect(res.body, r.url).not.toContain('"unauthorized"');
      else expect([res.statusCode, res.json().error], `${r.method} ${r.url}`).toEqual([401, 'unauthorized']);
    }
    expect((await call(w.app, 'GET', '/api/v1/nothing')).statusCode).toBe(401);
  });

  it.each([...ROLES.map((role) => [role, 'a person'] as const), ...(['viewer', 'auditor', 'operator'] as const).map((role) => [role, 'a program'] as const)])('gives %s as %s exactly its own rights', async (role: Role, who) => {
    const w = await makeApp();
    // Someone must stay an administrator, and the ids do not exist, so nothing here changes the others.
    signedIn(w.app, w.ctx, 'admin', 'Keeper');
    const headers: Record<string, string> =
      who === 'a person' ? { cookie: signedIn(w.app, w.ctx, role, 'Me').cookie } : { authorization: `Bearer ${w.ctx.tokens.create({ name: 'Me', role: role as TokenRole, days: 1 }).token}` };
    for (const r of real(w).filter((x) => !(x.method === 'DELETE' && x.url === '/api/v1/session'))) {
      const res = await send(w, r, headers);
      const label = `${role}: ${r.method} ${r.url} ${res.body.slice(0, 200)}`;
      const may = r.access === 'public' || r.access === 'signedIn' || can(role, r.access);
      if (may) expect(['unauthorized', 'not_allowed', 'forbidden'], label).not.toContain(res.statusCode < 400 ? '' : res.json().error);
      else expect([res.statusCode, res.json().error], label).toEqual([403, 'not_allowed']);
    }
  });

  it('gives the auditor no way to change anything but the own password and session', () => {
    const changes = Object.entries(allowed).filter(([k, a]) => !k.startsWith('GET') && (a === 'public' || a === 'signedIn' || can('auditor', a)));
    expect(changes.map(([k]) => k)).toEqual(['POST /api/v1/setup', 'POST /api/v1/session', 'DELETE /api/v1/session', 'PUT /api/v1/me/password']);
  });

  it('lets an operator delete only own work', async () => {
    const w = await makeApp();
    const [admin, onni, oona] = [signedIn(w.app, w.ctx, 'admin'), signedIn(w.app, w.ctx, 'operator', 'Onni'), signedIn(w.app, w.ctx, 'operator', 'Oona')];
    const make = async (p: typeof onni, name: string) => {
      const d = (await p.call('POST', '/api/v1/datasets', { name })).json();
      await p.call('POST', `/api/v1/datasets/${d.id}/questions`, QUESTION);
      return d as { id: string; createdBy: string };
    };
    const ep = (await admin.call('POST', '/api/v1/endpoints', fixtureEndpoint([{ ref: 'q-1', response: { retrieved: [], answer: 'x', citations: [] } }]))).json();
    const run = async (p: typeof onni, datasetId: string) => {
      const r = (await p.call('POST', '/api/v1/runs', { datasetId, endpointId: ep.id })).json();
      await w.ctx.runner.wait(r.id);
      return r as { id: string; createdBy: string };
    };
    const [shared, own] = [await make(onni, 'Shared'), await make(onni, 'Own')];
    expect(shared.createdBy).toBe(onni.person.id);
    const byOona = await run(oona, shared.id);
    const byOnni = await run(onni, own.id);
    expect((await oona.call('PUT', `/api/v1/datasets/${own.id}`, { name: 'Own, edited by a colleague' })).statusCode).toBe(200);
    expect((await oona.call('DELETE', `/api/v1/datasets/${own.id}`)).json().error).toBe('not_own_work');
    expect((await oona.call('DELETE', `/api/v1/runs/${byOnni.id}`)).json().error).toBe('not_own_work');
    // The dataset is Onni's, but the run in it is not.
    expect((await onni.call('DELETE', `/api/v1/datasets/${shared.id}`)).json().error).toBe('not_own_work');
    expect((await oona.call('DELETE', `/api/v1/runs/${byOona.id}`)).statusCode).toBe(204);
    expect((await onni.call('DELETE', `/api/v1/datasets/${shared.id}`)).statusCode).toBe(204);
    expect((await admin.call('DELETE', `/api/v1/datasets/${own.id}`)).statusCode).toBe(204);
  });
});

describe('the audit log', () => {
  it('has who did what to what, without credentials or the text of questions', async () => {
    const w = await makeApp();
    const [admin, auditor] = [signedIn(w.app, w.ctx, 'admin', 'Aino'), signedIn(w.app, w.ctx, 'auditor')];
    const ep = (await admin.call('POST', '/api/v1/endpoints', { name: 'REST', adapter: 'rest', settings: { rest: { url: 'https://rag.example.com/q' } } })).json();
    await admin.call('PUT', `/api/v1/endpoints/${ep.id}`, { name: 'REST', adapter: 'rest', settings: { topK: 3, rest: { url: 'https://rag.example.com/q?key=hidden-in-address' } } });
    await admin.call('PUT', `/api/v1/endpoints/${ep.id}/secret`, { secret: 'very-secret-api-key' });
    const ds = (await admin.call('POST', '/api/v1/datasets', { name: 'Handbook' })).json();
    await admin.call('POST', `/api/v1/datasets/${ds.id}/questions`, QUESTION);
    await admin.call('PUT', `/api/v1/datasets/${ds.id}`, { name: 'Handbook', judgeAuthorised: true });
    await admin.call('GET', `/api/v1/datasets/${ds.id}/export?format=csv`);
    await admin.call('HEAD', '/api/v1/export');
    await admin.call('GET', '/api/v1/export');
    // A change that is refused leaves no entry.
    await admin.call('PUT', `/api/v1/datasets/${ds.id}`, { name: 'Y' }, { 'if-match': '"99"' });

    const items = (await auditor.call('GET', '/api/v1/audit')).json().items as AuditEntry[];
    expect(items.map((e) => [e.action, e.targetName, e.details])).toEqual([
      ['installation.exported', '', {}],
      ['dataset.exported', 'Handbook', { format: 'csv' }],
      ['dataset.changed', 'Handbook', { modelEvaluation: 'allowed' }],
      ['question.created', 'Handbook', { question: 'q-1' }],
      ['dataset.created', 'Handbook', {}],
      ['endpoint.credential_stored', 'REST', {}],
      ['endpoint.changed', 'REST', { fields: ['topK', 'url'] }],
      ['endpoint.created', 'REST', {}],
    ]);
    expect(items.every((e) => e.actorKind === 'person' && e.actorId === admin.person.id && e.actorName === 'Aino' && e.address === '127.0.0.1')).toBe(true);
    expect(JSON.stringify(items)).not.toMatch(/very-secret|hidden-in-address|in advance/);

    const page = (await auditor.call('GET', '/api/v1/audit?limit=3')).json();
    const next = (await auditor.call('GET', `/api/v1/audit?limit=3&cursor=${page.nextCursor}`)).json();
    expect([...page.items, ...next.items].map((e: AuditEntry) => e.id)).toEqual(items.slice(0, 6).map((e) => e.id));
    expect((await auditor.call('GET', '/api/v1/settings')).json()).toMatchObject({ secretKeySet: true, adminTokenSet: false, auditRetentionDays: 365 });
  });

  it('cannot be changed, and loses only what is older than the setting', async () => {
    const db = openDatabase(':memory:');
    let now = new Date('2026-01-01T00:00:00Z');
    const { ctx } = await (await import('../src/app.ts')).buildApp({ config: { ...loadConfig({ DATABASE_PATH: ':memory:', CLIENT_DIR: '' }), auditRetentionDays: 30 }, db, now: () => now });
    ctx.audit.write({ kind: 'command', id: null, name: '', address: '' }, 'old');
    now = new Date('2026-01-20T00:00:00Z');
    ctx.audit.write({ kind: 'command', id: null, name: '', address: '' }, 'new');
    expect(() => db.exec("UPDATE audit_log SET action = 'x'")).toThrow(/cannot be changed/);
    now = new Date('2026-02-05T00:00:00Z');
    expect(ctx.audit.prune(30)).toBe(1);
    expect(ctx.audit.list(10).items.map((e) => e.action)).toEqual(['new']);
  });
});

describe('an installation of 0.1.0', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rqs-'));
  const path = join(dir, 'old.db');
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  beforeAll(() => {
    const old = new DatabaseSync(path);
    old.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)');
    old.exec(MIGRATIONS[0]!.sql);
    old.exec(`INSERT INTO schema_migrations VALUES (1, 'initial schema', '2026-12-18');
      INSERT INTO installation VALUES ('11111111-1111-4111-8111-111111111111', '2026-12-18');
      INSERT INTO datasets (id, name, language, source_id_pattern, created_at, updated_at) VALUES ('d1', 'Old', 'en', '.+', '2026-12-18', '2026-12-18');`);
    old.close();
  });

  it('keeps its data and works without signing in after the update', async () => {
    const db = openDatabase(path);
    const { app } = await (await import('../src/app.ts')).buildApp({ config: loadConfig({ DATABASE_PATH: path, CLIENT_DIR: '' }), db });
    expect((await call(app, 'GET', '/api/v1/info')).json()).toMatchObject({ installationId: '11111111-1111-4111-8111-111111111111', signIn: 'open', authenticated: true });
    expect((await call(app, 'GET', '/api/v1/datasets')).json().items).toMatchObject([{ id: 'd1', name: 'Old', createdBy: null }]);
    expect((await call(app, 'DELETE', '/api/v1/datasets/d1')).statusCode).toBe(204);
    await app.close();
    db.close();
  });

  it('has a command on the server that resets a password', async () => {
    const db = openDatabase(path);
    const people = new People(db);
    const person = people.create({ email: 'aino@example.com', name: 'Aino', role: 'admin', passwordHash: null });
    db.close();
    const env = { ...process.env, DATABASE_PATH: path };
    const out = execFileSync(process.execPath, ['src/reset-password.ts', 'Aino@example.com'], { env, encoding: 'utf8' });
    const password = /New password: (\S+)/.exec(out)![1]!;
    const again = openDatabase(path);
    expect(await verifyPassword(password, new People(again).passwordHash(person.id))).toBe(true);
    expect(again.prepare('SELECT actor_kind, action, target_name FROM audit_log ORDER BY id DESC LIMIT 1').get()).toEqual({ actor_kind: 'command', action: 'password.reset', target_name: 'Aino' });
    again.close();
    expect(spawnSync(process.execPath, ['src/reset-password.ts', 'nobody@example.com'], { env }).status).toBe(1);
    expect(spawnSync(process.execPath, ['src/reset-password.ts', 'x@example.com'], { env: { ...env, DATABASE_PATH: join(dir, 'missing.db') } }).status).toBe(2);
  });
});

describe('settings', () => {
  it('reads and checks the new ones', () => {
    expect(loadConfig({})).toMatchObject({ setupCode: null, trustProxy: false, auditRetentionDays: 365 });
    expect(loadConfig({ SETUP_CODE: 'given-beforehand', TRUST_PROXY: 'true', AUDIT_RETENTION_DAYS: '30' })).toMatchObject({ setupCode: 'given-beforehand', trustProxy: true, auditRetentionDays: 30 });
    expect(() => loadConfig({ SETUP_CODE: 'short', AUDIT_RETENTION_DAYS: '0' })).toThrow(/SETUP_CODE must be at least 8.*AUDIT_RETENTION_DAYS/);
  });
});

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig, type Config } from '../src/config.ts';
import type { AuditEntry } from '../src/domain/types.ts';
import { hashPassword } from '../src/security/password.ts';
import { identityFrom, roleFrom, safeNext } from '../src/security/oidc.ts';
import { SIGN_INS_PER_MINUTE, SIGN_OUTS_PER_MINUTE } from '../src/routes/sso.ts';
import { call, makeApp, signedIn } from './helpers.ts';
import { CLIENT_ID, CLIENT_SECRET, claimsOf, startProvider, type Claims, type FakeProvider } from './oidc-provider.ts';

const PUBLIC_URL = 'http://rag.localhost:3312';
const HOST = { host: 'rag.localhost:3312' };
const PASSWORD = 'a long password';
const LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';

type World = Awaited<ReturnType<typeof makeApp>>;
let provider: FakeProvider;
beforeAll(async () => void (provider = await startProvider()));
afterAll(() => provider.close());

const settings = (over: Partial<Config> = {}): Partial<Config> => ({
  publicUrl: PUBLIC_URL,
  oidc: {
    issuer: provider.issuer,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    providerName: null,
    redirectUri: `${PUBLIC_URL}/auth/oidc/callback`,
    postLogoutRedirectUri: `${PUBLIC_URL}/`,
  },
  ...over,
});
const only = () => settings({ localLogin: false });

/** The cookies of a browser. */
class Browser {
  readonly jar = new Map<string, string>();
  readonly w: World;
  constructor(w: World) {
    this.w = w;
  }
  headers() {
    return { ...HOST, cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') };
  }
  keep(res: { headers: Record<string, unknown> }) {
    for (const line of [res.headers['set-cookie'] ?? []].flat() as string[]) {
      const [pair, ...attributes] = line.split('; ');
      const i = pair!.indexOf('=');
      if (attributes.includes('Max-Age=0')) this.jar.delete(pair!.slice(0, i));
      else this.jar.set(pair!.slice(0, i), pair!.slice(i + 1));
    }
  }
  async get(url: string) {
    const res = await this.w.app.inject({ method: 'GET', url, headers: this.headers() });
    this.keep(res);
    return res;
  }
  async api(method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: unknown) {
    const res = await call(this.w.app, method, `/api/v1${path}`, payload, this.headers());
    this.keep(res);
    return res;
  }
  info = async () => (await this.api('GET', '/info')).json();

  /** Goes to the provider and returns with a token of these claims. */
  async signIn(claims: Claims, { query = '', idToken, state, code = 'the-code' }: { query?: string; idToken?: (nonce: string) => Promise<string>; state?: string; code?: string } = {}) {
    const start = await this.get(`/auth/oidc/login${query}`);
    expect(start.statusCode, start.body).toBe(303);
    const to = new URL(String(start.headers.location));
    const nonce = to.searchParams.get('nonce')!;
    provider.expectCode('the-code', idToken ? await idToken(nonce) : await provider.sign({ nonce, ...claims }), to.searchParams.get('code_challenge')!);
    return this.get(`/auth/oidc/callback?code=${code}&state=${state ?? to.searchParams.get('state')}&iss=${encodeURIComponent(provider.issuer)}`);
  }
}
const signedInWith = async (w: World, claims: Claims) => {
  const b = new Browser(w);
  const res = await b.signIn(claims);
  expect(res.statusCode, res.body).toBe(303);
  return b;
};
const log = (w: World): AuditEntry[] => w.ctx.audit.list(200).items;

describe('single sign-on', () => {
  it('goes to the provider with PKCE, state and nonce, and returns to the page that the person wanted', async () => {
    const w = await makeApp(settings());
    const b = new Browser(w);
    const start = await b.get('/auth/oidc/login?next=/%23/runs&lang=fi');
    const to = new URL(String(start.headers.location));
    expect(to.origin + to.pathname).toBe(`${provider.issuer}/auth`);
    expect(Object.fromEntries(to.searchParams)).toMatchObject({
      response_type: 'code',
      client_id: CLIENT_ID,
      redirect_uri: `${PUBLIC_URL}/auth/oidc/callback`,
      scope: 'openid profile email',
      code_challenge_method: 'S256',
      ui_locales: 'fi',
    });
    const cookie = String(start.headers['set-cookie']);
    expect(cookie).toMatch(/^rqs_oidc=.*; Path=\/auth\/oidc; HttpOnly; SameSite=Lax; Max-Age=600$/);
    // What the cookie has is sealed.
    expect(cookie).not.toContain(to.searchParams.get('state'));

    const back = await b.signIn(claimsOf('aino', 'admin', 'viewer'), { query: '?next=/%23/runs&lang=fi' });
    expect(back.statusCode).toBe(303);
    expect(back.headers.location).toBe('/#/runs');
    expect(String(back.headers['set-cookie'])).toMatch(/rqs_session=[^;]+; .*HttpOnly.*SameSite=Strict/);
    expect(b.jar.has('rqs_oidc')).toBe(false);
    expect(await b.info()).toMatchObject({ authenticated: true, language: 'fi', person: { name: 'aino example', email: 'aino@example.com', role: 'admin', sso: true, hasPassword: false } });
    // The language is told once.
    expect(await b.info()).not.toHaveProperty('language');
    expect(log(w).map((e) => [e.action, e.actorName, e.details])).toEqual([
      ['sign_in', 'aino example', { method: 'sso' }],
      ['person.created', 'aino example', { role: 'admin', method: 'sso' }],
    ]);
  });

  it('refuses a person without a level here, and makes no account', async () => {
    const w = await makeApp(settings());
    for (const roles of [[], ['owner']]) {
      const b = new Browser(w);
      const res = await b.signIn(claimsOf('nobody', ...roles), { query: '?lang=fi' });
      expect(res.statusCode).toBe(403);
      expect(res.body).toContain('Sinulla ei ole pääsyä tähän sovellukseen');
      expect(b.jar.has('rqs_session')).toBe(false);
    }
    expect(w.ctx.people.any()).toBe(false);
    expect(log(w)[0]).toMatchObject({ action: 'sign_in.failed', targetName: 'nobody example', details: { reason: 'no_access' } });
  });

  it('refuses what does not belong to this browser, and tokens that are not right', async () => {
    const w = await makeApp(settings());
    const claims = claimsOf('aino', 'admin');
    const bad: [string, Parameters<Browser['signIn']>[1]][] = [
      ['another state', { state: 'other' }],
      ['an unknown code', { code: 'other' }],
      ['another nonce', { idToken: () => provider.sign({ ...claims, nonce: 'other' }) }],
      ['another audience', { idToken: (nonce) => provider.sign({ ...claims, nonce, aud: 'other-app', azp: 'other-app' }) }],
      ['another issuer', { idToken: (nonce) => provider.sign({ ...claims, nonce, iss: 'https://other.example' }) }],
      ['an expired token', { idToken: (nonce) => provider.sign({ ...claims, nonce, iat: 1000, exp: 2000 }) }],
      ['an unknown key', { idToken: (nonce) => provider.signWithUnknownKey({ ...claims, nonce }) }],
    ];
    for (const [what, how] of bad) {
      const b = new Browser(w);
      const res = await b.signIn(claims, how);
      expect(res.statusCode, what).toBe(400);
      expect(b.jar.has('rqs_session'), what).toBe(false);
    }
    // No sign-in was started here, and the same answer does not work twice.
    expect((await new Browser(w).get('/auth/oidc/callback?code=the-code&state=x')).statusCode).toBe(400);
    expect(w.ctx.people.any()).toBe(false);
  });

  it('gives up a sign-in that took more than ten minutes', async () => {
    let now = Date.now();
    const w = await makeApp(settings(), { now: () => new Date(now) });
    const b = new Browser(w);
    const state = new URL(String((await b.get('/auth/oidc/login')).headers.location)).searchParams.get('state');
    now += 601_000;
    expect((await b.get(`/auth/oidc/callback?code=the-code&state=${state}`)).statusCode).toBe(400);
  });

  it('tells when the provider does not answer, and works again when it does', async () => {
    const gone = settings();
    gone.oidc = { ...gone.oidc!, issuer: 'http://127.0.0.1:9' };
    const w = await makeApp(gone);
    const res = await new Browser(w).get('/auth/oidc/login?lang=en');
    expect(res.statusCode).toBe(503);
    expect(res.body).toContain('The sign-in service does not answer right now.');
    // The application itself works.
    expect((await new Browser(w).api('GET', '/info')).statusCode).toBe(200);
  });

  it('has a limit of its own for each address', async () => {
    const w = await makeApp(settings({ trustProxy: true }));
    const get = (url: string, address: string) => w.app.inject({ url, headers: { ...HOST, 'x-forwarded-for': address, 'accept-language': 'fi' } });
    for (let i = 0; i < SIGN_INS_PER_MINUTE; i++) expect((await get('/auth/oidc/callback?code=x&state=x', '203.0.113.5')).statusCode).toBe(400);
    const res = await get('/auth/oidc/callback?code=x&state=x', '203.0.113.5');
    expect(res.statusCode).toBe(429);
    expect(res.body).toContain('Osoitteestasi tulee liian monta pyyntöä.');
    expect((await get('/auth/oidc/callback?code=x&state=x', '198.51.100.7')).statusCode).toBe(400);
    expect((await get('/api/v1/info', '203.0.113.5')).statusCode).toBe(200);
  });

  it('returns only to this application', () => {
    for (const next of ['//evil.example', '/\\evil.example', 'https://evil.example', 'runs', '/a\nb', undefined, ['/x']]) expect(safeNext(next), String(next)).toBe('/');
    expect(safeNext('/#/runs/1')).toBe('/#/runs/1');
  });

  it('takes the most privileged level that it knows', () => {
    expect(roleFrom(['Viewer', 'OPERATOR', 'auditor', 'owner'])).toBe('operator');
    expect(roleFrom(['operator', 'admin'])).toBe('admin');
    expect(roleFrom(['viewer', 'auditor'])).toBe('auditor');
    expect(roleFrom(['editor'])).toBeNull();
    expect(roleFrom('admin')).toBeNull();
    // The levels of another application do not count.
    expect(identityFrom({ resource_access: { other: { roles: ['admin'] } } }, CLIENT_ID).role).toBeNull();
  });

  it('is off without the settings', async () => {
    const w = await makeApp();
    for (const url of ['/auth/oidc/login', '/auth/oidc/callback']) expect((await call(w.app, 'GET', url)).headers.location).toBeUndefined();
    expect((await call(w.app, 'GET', '/api/v1/info')).json()).toMatchObject({ signIn: 'open', sso: null, ssoAuto: false });
  });
});

describe('the account of a person', () => {
  const mail = (address: string, verified: boolean) => ({ email: address, email_verified: verified });

  it('is found by the subject and follows the provider at every sign-in', async () => {
    const w = await makeApp(settings());
    await signedInWith(w, claimsOf('aino', 'admin'));
    const b = await signedInWith(w, { ...claimsOf('aino', 'viewer'), name: 'Aino Uusi', email: 'aino.uusi@example.com' });
    expect((await b.info()).person).toMatchObject({ name: 'Aino Uusi', email: 'aino.uusi@example.com', role: 'viewer' });
    expect(w.ctx.people.list(10).items).toHaveLength(1);
    expect(log(w)[1]).toMatchObject({ action: 'person.changed', details: { from: 'admin', to: 'viewer', fields: ['name', 'email'], method: 'sso' } });
  });

  it('is linked by a verified email address, keeps its password, and is not linked by one that is not verified', async () => {
    const w = await makeApp(settings());
    const old = w.ctx.people.create({ email: 'Aino@Example.com', name: 'Aino', role: 'operator', passwordHash: await hashPassword(PASSWORD) });
    const refused = await new Browser(w).signIn({ ...claimsOf('aino', 'admin'), email_verified: false });
    expect(refused.statusCode).toBe(403);
    expect(refused.body).toContain('Someone here already has your email address');
    expect(w.ctx.people.get(old.id)).toMatchObject({ sso: false, role: 'operator' });

    const b = await signedInWith(w, claimsOf('aino', 'admin'));
    expect((await b.info()).person).toMatchObject({ id: old.id, role: 'admin', sso: true, hasPassword: true });
    expect((await new Browser(w).api('POST', '/session', { email: 'aino@example.com', password: PASSWORD })).statusCode).toBe(204);
  });

  it('may be new with an address that is not verified', async () => {
    const w = await makeApp(settings());
    const b = await signedInWith(w, { ...claimsOf('aino', 'viewer'), ...mail('aino@example.com', false) });
    expect((await b.info()).person).toMatchObject({ email: 'aino@example.com', role: 'viewer' });
  });

  it('keeps its address when the new one is not verified, and takes it when it is', async () => {
    const w = await makeApp(settings());
    await signedInWith(w, claimsOf('aino', 'viewer'));
    const unverified = await signedInWith(w, { ...claimsOf('aino', 'operator'), name: 'Aino Uusi', ...mail('uusi@example.com', false) });
    expect((await unverified.info()).person).toMatchObject({ email: 'aino@example.com', name: 'Aino Uusi', role: 'operator' });
    const verified = await signedInWith(w, { ...claimsOf('aino', 'operator'), name: 'Aino Uusi', ...mail('uusi@example.com', true) });
    expect((await verified.info()).person).toMatchObject({ email: 'uusi@example.com' });
  });

  it('does not take the address of somebody else', async () => {
    const w = await makeApp(settings());
    await signedInWith(w, claimsOf('bertta', 'viewer'));
    await signedInWith(w, claimsOf('aino', 'viewer'));
    const b = await signedInWith(w, { ...claimsOf('aino', 'viewer'), ...mail('bertta@example.com', true) });
    expect((await b.info()).person).toMatchObject({ email: 'aino@example.com' });
  });

  it('cannot be used to wait for the level of somebody else', async () => {
    const w = await makeApp(settings());
    // Mallory has an account with a password here, and it is linked.
    const mallory = w.ctx.people.create({ email: 'mallory@example.com', name: 'Mallory', role: 'viewer', passwordHash: await hashPassword(PASSWORD) });
    await signedInWith(w, claimsOf('mallory', 'viewer'));
    // Mallory writes the address of the boss into the provider, which has not verified it.
    const waiting = await signedInWith(w, { ...claimsOf('mallory', 'viewer'), ...mail('boss@example.com', false) });
    // The boss signs in for the first time.
    const boss = await signedInWith(w, claimsOf('boss', 'admin'));
    expect((await boss.info()).person.id).not.toBe(mallory.id);
    expect((await waiting.info()).person).toMatchObject({ id: mallory.id, role: 'viewer', email: 'mallory@example.com' });
    expect((await waiting.api('GET', '/people')).statusCode).toBe(403);
    expect((await new Browser(w).api('POST', '/session', { email: 'boss@example.com', password: PASSWORD })).statusCode).toBe(401);
  });

  it('that goes over to another subject loses the sessions and the password of the earlier one', async () => {
    const w = await makeApp(settings());
    // Mallory was first here with the address of the boss, and got a password too.
    const mallory = await signedInWith(w, { ...claimsOf('mallory', 'viewer'), ...mail('boss@example.com', false) });
    const { id } = (await mallory.info()).person;
    w.ctx.people.setPassword(id, await hashPassword(PASSWORD));
    const byPassword = new Browser(w);
    expect((await byPassword.api('POST', '/session', { email: 'boss@example.com', password: PASSWORD })).statusCode).toBe(204);
    expect((await byPassword.info()).authenticated).toBe(true);

    // Another subject with the same address is refused until the provider has verified it.
    expect((await new Browser(w).signIn({ ...claimsOf('boss', 'admin'), email_verified: false })).statusCode).toBe(403);
    expect((await mallory.info()).authenticated).toBe(true);

    const boss = await signedInWith(w, claimsOf('boss', 'admin'));
    expect((await boss.info()).person).toMatchObject({ id, role: 'admin', hasPassword: false });
    expect((await mallory.info()).authenticated).toBe(false);
    expect((await byPassword.info()).authenticated).toBe(false);
    expect((await new Browser(w).api('POST', '/session', { email: 'boss@example.com', password: PASSWORD })).statusCode).toBe(401);
    expect(log(w).find((e) => e.action === 'person.changed')?.details.fields).toContain('sso_account');
    // Mallory's subject has no account any more, and the address is taken.
    expect((await new Browser(w).signIn({ ...claimsOf('mallory', 'viewer'), ...mail('boss@example.com', false) })).statusCode).toBe(403);
  });

  it('stays closed when it was closed here', async () => {
    const w = await makeApp(settings());
    const b = await signedInWith(w, claimsOf('aino', 'viewer'));
    const p = (await b.info()).person;
    w.ctx.people.update(p.id, { ...p, closed: true });
    const res = await new Browser(w).signIn(claimsOf('aino', 'admin'));
    expect(res.statusCode).toBe(403);
    expect(res.body).toContain('Your account in this application is closed.');
    expect((await b.info()).authenticated).toBe(false);
  });

  it('needs an email address', async () => {
    const w = await makeApp(settings());
    const { email: _email, ...claims } = claimsOf('aino', 'viewer');
    expect((await new Browser(w).signIn(claims)).body).toContain('Your account has no email address.');
  });

  it('may lose the level of the last administrator, because the provider decides it', async () => {
    const w = await makeApp(settings());
    await signedInWith(w, claimsOf('aino', 'admin'));
    const b = await signedInWith(w, claimsOf('aino', 'viewer'));
    expect((await b.info()).person.role).toBe('viewer');
  });
});

describe('only single sign-on', () => {
  it('goes straight to the provider, but not in a loop or after signing out', async () => {
    const w = await makeApp(only());
    const b = new Browser(w);
    expect(await b.info()).toMatchObject({ signIn: 'sso', authRequired: true, ssoAuto: true, signedOut: false });
    // Sent there less than a minute ago.
    expect(await b.info()).toMatchObject({ ssoAuto: false });
    b.jar.delete('rqs_sso_auto');
    await b.signIn(claimsOf('aino', 'admin'));
    expect(await b.info()).toMatchObject({ authenticated: true, ssoAuto: false });

    const out = await b.api('DELETE', '/session');
    expect(out.statusCode).toBe(200);
    const to = new URL(out.json().signOutUrl);
    expect(to.origin + to.pathname).toBe(`${provider.issuer}/logout`);
    expect(to.searchParams.get('post_logout_redirect_uri')).toBe(`${PUBLIC_URL}/`);
    expect(to.searchParams.get('id_token_hint')!.split('.')).toHaveLength(3);
    expect(await b.info()).toMatchObject({ authenticated: false, ssoAuto: false, signedOut: true });
    // The next sign-in ends the message.
    await b.signIn(claimsOf('aino', 'admin'));
    expect(b.jar.has('rqs_signed_out')).toBe(false);
  });

  it('has no passwords, no setup and no adding of people', async () => {
    const w = await makeApp({ ...only(), setupCode: 'setup-code-for-tests' });
    expect(w.ctx.setupCode).toBeNull();
    const b = await signedInWith(w, claimsOf('aino', 'admin'));
    const { id } = (await b.info()).person;
    const refused: [Parameters<Browser['api']>[0], string, unknown][] = [
      ['POST', '/setup', { code: 'setup-code-for-tests', name: 'X', email: 'x@example.com', password: PASSWORD }],
      ['POST', '/session', { email: 'aino@example.com', password: PASSWORD }],
      ['PUT', '/me/password', { current: PASSWORD, password: PASSWORD }],
      ['POST', '/people', { name: 'X', email: 'x@example.com', role: 'viewer', password: PASSWORD }],
      ['PUT', `/people/${id}/password`, { password: PASSWORD }],
    ];
    for (const [method, path, payload] of refused) {
      const res = await b.api(method, path, payload);
      expect([res.statusCode, res.json().error], path).toEqual([404, 'local_login_off']);
    }
    expect((await b.api('GET', '/settings')).json()).toMatchObject({ oidcIssuer: provider.issuer, localLogin: false });
  });

  it('still lets programs in with the administrator token', async () => {
    const adminToken = 'a-long-admin-token-for-tests';
    const w = await makeApp({ ...only(), adminToken });
    expect((await call(w.app, 'GET', '/api/v1/datasets', undefined, { ...HOST, authorization: `Bearer ${adminToken}` })).statusCode).toBe(200);
    expect((await call(w.app, 'GET', '/api/v1/datasets', undefined, HOST)).statusCode).toBe(401);
  });
});

describe('single sign-on beside passwords', () => {
  it('needs signing in from the start, and never goes to the provider by itself', async () => {
    const w = await makeApp(settings());
    const b = new Browser(w);
    expect(await b.info()).toMatchObject({ signIn: 'setup', authRequired: true, ssoAuto: false, sso: { providerName: null } });
    expect((await b.api('GET', '/datasets')).statusCode).toBe(401);
    // The first person from the provider ends the setup.
    await signedInWith(w, claimsOf('aino', 'admin'));
    expect((await b.info()).signIn).toBe('password');
    expect((await b.api('POST', '/setup', { code: w.ctx.setupCode, name: 'X', email: 'x@example.com', password: PASSWORD })).json().error).toBe('already_set_up');
  });

  it('signs a password session out only here', async () => {
    const w = await makeApp(settings());
    const { cookie } = signedIn(w.app, w.ctx, 'admin');
    expect((await call(w.app, 'DELETE', '/api/v1/session', undefined, { ...HOST, cookie })).statusCode).toBe(204);
  });
});

describe('signing out from the provider', () => {
  const logout = (w: World, token?: string, headers: Record<string, string> = {}) =>
    w.app.inject({
      method: 'POST',
      url: '/auth/oidc/backchannel-logout',
      // The provider can use an address inside the network.
      headers: { host: 'rag:8080', 'content-type': 'application/x-www-form-urlencoded', ...headers },
      payload: token === undefined ? '' : new URLSearchParams({ logout_token: token }).toString(),
    });
  const logoutToken = (claims: Claims = {}) => provider.sign({ aud: CLIENT_ID, jti: 'j', events: { [LOGOUT_EVENT]: {} }, ...claims });

  it('ends the session with the sid, and leaves another browser and a password session', async () => {
    const w = await makeApp(settings());
    const one = await signedInWith(w, { ...claimsOf('aino', 'admin'), sid: 'sid-1' });
    const two = await signedInWith(w, { ...claimsOf('aino', 'admin'), sid: 'sid-2' });
    const byPassword = new Browser(w);
    byPassword.jar.set('rqs_session', w.ctx.sessions.create((await one.info()).person.id));

    const unknown = await logout(w, await logoutToken({ sub: 'sub-aino', sid: 'other' }));
    expect([unknown.statusCode, unknown.body, unknown.headers['cache-control']]).toEqual([200, '', 'no-store']);
    expect((await one.info()).authenticated).toBe(true);

    expect((await logout(w, await logoutToken({ sub: 'sub-aino', sid: 'sid-1' }))).statusCode).toBe(200);
    expect((await one.api('GET', '/datasets')).statusCode).toBe(401);
    expect((await two.info()).authenticated).toBe(true);
    expect((await byPassword.info()).authenticated).toBe(true);
    expect(log(w)[0]).toMatchObject({ action: 'sign_out', actorName: 'aino example', details: { method: 'sso' } });

    // Without a sid: everywhere, but not the password session.
    await signedInWith(w, { ...claimsOf('bertta', 'viewer'), sid: 'sid-3' });
    expect((await logout(w, await logoutToken({ sub: 'sub-aino' }))).statusCode).toBe(200);
    expect((await two.info()).authenticated).toBe(false);
    expect((await byPassword.info()).authenticated).toBe(true);
  });

  it('refuses tokens that are not right, and ends nothing', async () => {
    const w = await makeApp(settings());
    const b = await signedInWith(w, { ...claimsOf('aino', 'admin'), sid: 'sid-1' });
    const who = { sub: 'sub-aino', sid: 'sid-1' };
    const now = Math.floor(Date.now() / 1000);
    const none = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify({ iss: provider.issuer, aud: CLIENT_ID, iat: now, exp: now + 60, events: { [LOGOUT_EVENT]: {} }, ...who })).toString('base64url')}.`;
    const bad: Record<string, string | undefined> = {
      missing: undefined,
      'not a token': 'x',
      unsigned: none,
      'another key': await provider.signWithUnknownKey({ aud: CLIENT_ID, events: { [LOGOUT_EVENT]: {} }, ...who }),
      'another issuer': await logoutToken({ ...who, iss: 'https://other.example' }),
      'another audience': await logoutToken({ ...who, aud: 'other-app' }),
      expired: await logoutToken({ ...who, iat: now - 600, exp: now - 300 }),
      'no event': await provider.sign({ aud: CLIENT_ID, ...who }),
      'an event that is not an object': await logoutToken({ ...who, events: { [LOGOUT_EVENT]: true } }),
      'a nonce': await logoutToken({ ...who, nonce: 'n' }),
      'the ID token': await provider.sign({ ...claimsOf('aino', 'admin'), ...who, nonce: 'n' }),
      'no person and no session': await logoutToken(),
    };
    for (const [what, token] of Object.entries(bad)) {
      const res = await logout(w, token);
      expect([res.statusCode, res.json(), res.headers['cache-control']], what).toEqual([400, { error: 'invalid_request' }, 'no-store']);
    }
    expect((await logout(w, 'x', { 'content-type': 'application/json' })).statusCode).toBe(400);
    expect((await logout(w, 'x'.repeat(70_000))).statusCode).toBe(400);
    expect((await b.info()).authenticated).toBe(true);
  });

  it('has a limit of its own', async () => {
    const w = await makeApp(settings());
    for (let i = 0; i < SIGN_OUTS_PER_MINUTE; i++) if ((await logout(w, 'x')).statusCode !== 400) throw new Error(`Request ${i} was not refused`);
    const res = await logout(w, await logoutToken({ sid: 'sid-1' }));
    expect([res.statusCode, res.json()]).toEqual([429, { error: 'rate_limited' }]);
  });

  it('answers 503 when the keys do not come, and 404 without single sign-on', async () => {
    const w = await makeApp(settings());
    const token = await logoutToken({ sid: 'sid-1' });
    provider.keys.down = true;
    try {
      const res = await logout(w, token);
      expect([res.statusCode, res.json()]).toEqual([503, { error: 'unavailable' }]);
    } finally {
      provider.keys.down = false;
    }
    expect((await logout(w, token)).statusCode).toBe(200);
    expect((await logout(await makeApp(), token)).statusCode).toBe(404);
  });
});

describe('the settings of single sign-on', () => {
  const env = (over: Record<string, string>) => loadConfig({ DATABASE_PATH: ':memory:', ...over });
  const full = { OIDC_ISSUER: 'https://auth.example.com/realms/main', OIDC_CLIENT_ID: CLIENT_ID, OIDC_CLIENT_SECRET: CLIENT_SECRET, PUBLIC_URL: 'https://rag.example.com' };

  it('are complete or refused', () => {
    expect(env({}).oidc).toBeNull();
    expect(env({ AUTH_LOCAL_LOGIN: 'false' }).localLogin).toBe(true);
    expect(env({ ...full, OIDC_PROVIDER_NAME: 'Example', AUTH_LOCAL_LOGIN: 'false' })).toMatchObject({
      localLogin: false,
      oidc: { providerName: 'Example', redirectUri: 'https://rag.example.com/auth/oidc/callback', postLogoutRedirectUri: 'https://rag.example.com/' },
    });
    for (const key of Object.keys(full)) expect(() => env({ ...full, [key]: '' }), key).toThrow(key);
  });

  it('accept plain http only on this computer, or when it is allowed', () => {
    const issuer = (OIDC_ISSUER: string, more = {}) => env({ ...full, OIDC_ISSUER, ...more });
    for (const host of ['localhost:8080', 'auth.localhost', '127.0.0.1:8080']) expect(issuer(`http://${host}/realms/main`).oidc).not.toBeNull();
    expect(() => issuer('http://keycloak:8080/realms/main')).toThrow('OIDC_ALLOW_HTTP');
    expect(issuer('http://keycloak:8080/realms/main', { OIDC_ALLOW_HTTP: 'true' }).oidc).not.toBeNull();
    expect(() => issuer('ftp://auth.example.com')).toThrow('OIDC_ISSUER');
    expect(() => issuer('auth.example.com')).toThrow('OIDC_ISSUER');
  });

  it('take the secret from a file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rqs-sso-'));
    try {
      writeFileSync(join(dir, 'secret'), `${CLIENT_SECRET}\n`);
      expect(env({ ...full, OIDC_CLIENT_SECRET: '', OIDC_CLIENT_SECRET_FILE: join(dir, 'secret') }).oidc?.clientSecret).toBe(CLIENT_SECRET);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('end the sessions of a way to sign in that is no longer there', async () => {
    const w = await makeApp(settings());
    const b = await signedInWith(w, claimsOf('aino', 'admin'));
    const { id } = (await b.info()).person;
    const localSession = w.ctx.sessions.create(id);
    w.ctx.sessions.endUnavailable(true, false);
    expect(w.ctx.sessions.find(localSession)).toBeNull();
    expect((await b.info()).authenticated).toBe(true);
    w.ctx.sessions.endUnavailable(false, true);
    expect((await b.info()).authenticated).toBe(false);
  });
});

describe('the log of the server', () => {
  it('has no tokens or codes', async () => {
    const lines: string[] = [];
    const w = await makeApp(settings(), { logger: { level: 'info', stream: { write: (line: string) => void lines.push(line) } } });
    const b = new Browser(w);
    const claims = claimsOf('aino', 'admin');
    let idToken = 'none yet';
    await b.signIn(claims, { idToken: async (nonce) => (idToken = await provider.sign({ ...claims, nonce })) });
    await b.signIn(claims, { code: 'a-secret-code' });
    await b.api('DELETE', '/session');
    const all = lines.join('\n');
    for (const secret of [idToken, CLIENT_SECRET, 'a-secret-code', b.jar.get('rqs_session') ?? 'no-session']) expect(all).not.toContain(secret);
  });
});

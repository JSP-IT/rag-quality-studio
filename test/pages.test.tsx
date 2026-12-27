import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App';
import { request, type AuditEntry, type Role } from '../src/api';
import { translator } from '../src/i18n';
import { en } from '../src/i18n/en';
import { detailText } from '../src/pages/AuditLog';
import { fakeServer, info } from './fake-server';

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const dataset = { id: 'd1', name: 'Handbook', description: '', language: 'en', sourceIdPattern: '.+', judgeAuthorised: false, judgeAuthorisedAt: null, demo: false, createdBy: 'other', questionCount: 0, version: 1, createdAt: '2026-12-27T10:00:00Z', updatedAt: '2026-12-27T10:00:00Z' };

beforeEach(() => localStorage.clear());

describe('signing in', () => {
  it('asks for an email address and a password', async () => {
    let signedIn = false;
    const sent = fakeServer({
      'GET /info': () => info({ authenticated: signedIn, ...(signedIn ? {} : { person: null, permissions: [] }) }, 'viewer'),
      'POST /session': () => ((signedIn = true), new Response(null, { status: 204 })),
    });
    render(<App />);
    type(await screen.findByLabelText('Email address').then(() => 'Email address'), 'aino@example.com');
    type('Password', 'a long password');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('link', { name: 'My account: Aino Example' })).toBeVisible();
    expect(sent.find((s) => s.path === '/session')!.body).toEqual({ email: 'aino@example.com', password: 'a long password' });
  });

  it('asks for the token before the first administrator has been made', async () => {
    fakeServer({ 'GET /info': info({ authRequired: true, authenticated: false, signIn: 'token', permissions: [] }) });
    render(<App />);
    expect(await screen.findByLabelText('Administrator token')).toBeVisible();
    expect(screen.queryByLabelText('Email address')).toBeNull();
  });

  it('makes the first administrator with the setup code', async () => {
    const sent = fakeServer({ 'GET /info': info({ authRequired: true, authenticated: false, signIn: 'setup', permissions: [] }), 'POST /setup': {} });
    render(<App />);
    await screen.findByRole('heading', { level: 1, name: 'Make the first administrator' });
    type('Setup code', 'the-code');
    type('Name', 'Aino');
    type('Email address', 'aino@example.com');
    type('New password', 'a long password');
    type('New password again', 'another password');
    fireEvent.click(screen.getByRole('button', { name: 'Make administrator' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('not the same');
    type('New password again', 'a long password');
    fireEvent.click(screen.getByRole('button', { name: 'Make administrator' }));
    await waitFor(() => expect(sent.find((s) => s.path === '/setup')?.body).toEqual({ code: 'the-code', name: 'Aino', email: 'aino@example.com', password: 'a long password' }));
  });

  it('comes back when the session has ended', async () => {
    let ended = false;
    fakeServer({
      'GET /info': () => info(ended ? { authenticated: false, person: null, permissions: [] } : {}, 'viewer'),
      'GET /runs': () => ((ended = true), new Response(JSON.stringify({ error: 'unauthorized', message: 'Sign in first.' }), { status: 401 })),
    });
    window.location.hash = '#/runs';
    render(<App />);
    expect(await screen.findByLabelText('Password')).toBeVisible();
  });
});

describe('single sign-on', () => {
  const out = { authenticated: false, authRequired: true, person: null, permissions: [], sso: { providerName: null } };
  const replace = vi.fn();
  const assign = vi.fn();
  beforeEach(() => {
    replace.mockReset();
    assign.mockReset();
    window.location.hash = '#/runs';
    // jsdom does not go to other pages.
    vi.stubGlobal('location', { hash: '#/runs', hostname: 'localhost', protocol: 'http:', replace, assign });
  });
  afterEach(() => void vi.unstubAllGlobals());

  it('is offered beside the password, with the page to return to and the language', async () => {
    fakeServer({ 'GET /info': info({ ...out, signIn: 'password' }) });
    render(<App />);
    expect(await screen.findByRole('link', { name: 'Sign in with single sign-on' })).toHaveAttribute('href', 'auth/oidc/login?next=%2F%23%2Fruns&lang=en');
    expect(screen.getByLabelText('Password')).toBeVisible();
    expect(replace).not.toHaveBeenCalled();
  });

  it('is the only way when passwords are off, and starts by itself only when the server says so', async () => {
    fakeServer({ 'GET /info': info({ ...out, signIn: 'sso', signedOut: true, sso: { providerName: 'Example' } }) });
    const page = render(<App />);
    expect(await screen.findByRole('link', { name: 'Sign in with Example' })).toBeVisible();
    expect(screen.getByText('You have signed out.')).toBeVisible();
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(replace).not.toHaveBeenCalled();
    page.unmount();

    fakeServer({ 'GET /info': info({ ...out, signIn: 'sso', ssoAuto: true }) });
    render(<App />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('auth/oidc/login?next=%2F%23%2Fruns&lang=en'));
  });

  it('takes the language of the sign-in address, and signs out at the provider too', async () => {
    fakeServer({
      'GET /info': info({ signIn: 'sso', language: 'fi', sso: { providerName: null }, person: { id: 'me', name: 'Aino Example', email: 'aino@example.com', role: 'admin', sso: true, hasPassword: false } }, 'admin'),
      'DELETE /session': { signOutUrl: 'https://auth.example.com/logout?x=1' },
    });
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Kirjaudu ulos' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://auth.example.com/logout?x=1'));
    expect(localStorage.getItem('rag-quality-studio.language')).toBe('fi');
  });

  it('leaves the names, the levels and the passwords to the sign-in service', async () => {
    const person = { id: 'me', name: 'Aino Example', email: 'aino@example.com', role: 'admin' as const, sso: true, hasPassword: false };
    vi.unstubAllGlobals();
    fakeServer({
      'GET /info': info({ signIn: 'sso', sso: { providerName: null }, person }, 'admin'),
      'GET /people': { items: [{ ...person, closed: false, version: 1 }, { ...person, id: 'p2', name: 'Onni Example', closed: false, version: 1 }], nextCursor: null },
    });
    window.location.hash = '#/people';
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Onni Example' }));
    expect(screen.queryByRole('button', { name: 'Add a person' })).toBeNull();
    expect(screen.queryByRole('button', { name: /New password/ })).toBeNull();
    expect(screen.getByLabelText('Name')).toBeDisabled();
    expect(screen.getByLabelText('Level', { selector: 'select' })).toBeDisabled();
    expect(screen.getByLabelText('The account is closed')).toBeEnabled();
    window.location.hash = '#/account';
    expect(await screen.findByText('You have no password here, because you sign in with single sign-on.')).toBeVisible();
    expect(screen.queryByLabelText('Current password')).toBeNull();
  });
});

describe('tokens of programs', () => {
  const token = { id: 't1', name: 'Nightly check', role: 'operator', createdAt: '2026-12-27T10:00:00Z', expiresAt: '2027-03-27T10:00:00Z', expired: false, lastUsedAt: null };
  beforeEach(() => void (window.location.hash = '#/people'));

  it('are made by an administrator, shown once, and revoked after a question', async () => {
    const items: object[] = [{ ...token, id: 't0', name: 'Old check', expired: true }];
    const sent = fakeServer({
      'GET /info': info({}, 'admin'),
      'GET /tokens': () => ({ items, nextCursor: null }),
      'POST /tokens': () => (items.unshift(token), { ...token, token: 'rqs_shown-once' }),
      'DELETE /tokens/t0': () => (items.pop(), new Response(null, { status: 204 })),
    });
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Make a token' }));
    expect([...(screen.getByLabelText('Level of the token') as HTMLSelectElement).options].map((o) => o.value)).toEqual(['viewer', 'auditor', 'operator']);
    type('Purpose', 'Nightly check');
    type('Level of the token', 'operator');
    fireEvent.click(screen.getByRole('button', { name: 'Make a token' }));
    expect(await screen.findByLabelText('Token “Nightly check”')).toHaveValue('rqs_shown-once');
    expect(sent.find((s) => s.method === 'POST')!.body).toEqual({ name: 'Nightly check', role: 'operator', days: 90 });
    fireEvent.click(screen.getByRole('button', { name: 'I have copied it' }));
    expect(screen.queryByDisplayValue('rqs_shown-once')).toBeNull();

    expect(within(screen.getByRole('row', { name: /Old check/ })).getByText('Expired')).toBeVisible();
    const ask = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const revoke = screen.getByRole('button', { name: 'Revoke the token “Old check”' });
    fireEvent.click(revoke);
    expect(sent.some((s) => s.method === 'DELETE')).toBe(false);
    fireEvent.click(revoke);
    await waitFor(() => expect(screen.queryByText('Old check')).toBeNull());
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('are only read by an auditor, and are not there while nobody signs in', async () => {
    fakeServer({ 'GET /info': info({}, 'auditor'), 'GET /tokens': { items: [token], nextCursor: null } });
    const page = render(<App />);
    expect(await screen.findByRole('row', { name: /Nightly check.*Operator.*Not used yet/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Revoke|Make a token/ })).toBeNull();
    page.unmount();
    fakeServer({ 'GET /info': info() });
    render(<App />);
    expect(await screen.findByRole('heading', { level: 2, name: 'Levels' })).toBeVisible();
    expect(screen.queryByText('Tokens of programs')).toBeNull();
  });
});

describe('what each level sees', () => {
  const menu = async (role: Role) => {
    fakeServer({ 'GET /info': info({}, role), 'GET /datasets': { items: [dataset], nextCursor: null }, 'GET /datasets/d1': dataset });
    render(<App />);
    const nav = await screen.findByRole('navigation', { name: 'Main' });
    return within(nav)
      .getAllByRole('link')
      .map((a) => a.textContent);
  };

  it('people and the audit log only for auditors and administrators', async () => {
    const all = ['Overview', 'Datasets', 'Endpoints', 'Runs', 'Compare', 'People', 'Audit log', 'Settings'];
    expect(await menu('auditor')).toEqual(all);
    window.location.hash = '#/people';
    // The auditor reads: there is nothing to press but the refresh and signing out.
    expect(await screen.findByRole('heading', { level: 1, name: 'People' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Add a person' })).toBeNull();
  });

  it('nothing to change for a viewer', async () => {
    expect(await menu('viewer')).toEqual(['Overview', 'Datasets', 'Endpoints', 'Runs', 'Compare', 'Settings']);
    window.location.hash = '#/datasets/d1';
    await screen.findByRole('heading', { level: 1, name: 'Handbook' });
    for (const name of ['Add question', 'Save', 'Delete dataset']) expect(screen.queryByRole('button', { name })).toBeNull();
    expect(screen.getAllByLabelText('Name')[0]).toBeDisabled();
    for (const hash of ['#/audit', '#/runs/new', '#/endpoints/new']) {
      window.location.hash = hash;
      expect(await screen.findByRole('heading', { level: 1, name: 'Not allowed' })).toBeVisible();
    }
  });

  it('work, but no deleting of others’ work, for an operator', async () => {
    await menu('operator');
    window.location.hash = '#/datasets/d1';
    expect(await screen.findByRole('button', { name: 'Add question' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Delete the dataset' })).toBeNull();
    expect(document.querySelector('.danger-zone')).toBeNull();
  });
});

describe('an endpoint', () => {
  it('is loaded again when the level changes, so that what was hidden is not saved', async () => {
    let role: Role = 'operator';
    const mapping = { retrievedPath: '$.retrieved', retrievedIdField: 'id', retrievedRankField: '', retrievedScoreField: '', answerPath: '', citedIdsPath: '', abstainedPath: '' };
    const endpoint = () => {
      const [url, tenant] = role === 'admin' ? ['https://rag.example.com/?key=1', 'north'] : ['https://rag.example.com/', '•••'];
      const settings = { topK: 10, timeoutMs: 30000, maxResponseBytes: 2097152, abstention: { useFlag: true, emptyCitations: false, phrases: [] }, fixture: null };
      const rest = { url, method: 'GET', headers: { 'X-Tenant': tenant }, authHeader: '', authPrefix: '', bodyTemplate: '', mapping };
      return { id: 'e1', name: 'REST', description: '', adapter: 'rest', settings: { ...settings, rest }, hasSecret: false, demo: false, version: 1, createdAt: '', updatedAt: '' };
    };
    const sent = fakeServer({
      'GET /info': () => info({}, role),
      'GET /endpoints/e1': endpoint,
      'PUT /endpoints/e1': endpoint,
      'GET /refused': () => new Response(JSON.stringify({ error: 'not_allowed', message: '' }), { status: 403 }),
    });
    window.location.hash = '#/endpoints/e1';
    render(<App />);
    expect(await screen.findByLabelText('Extra headers')).toHaveValue('X-Tenant: •••');
    expect(screen.getByLabelText('Extra headers')).toBeDisabled();
    expect(screen.getByText(/^The values are shown only to administrators/)).toBeVisible();

    role = 'admin';
    await request('GET', '/refused').catch(() => undefined);
    await waitFor(() => expect(screen.getByLabelText('Extra headers')).toHaveValue('X-Tenant: north'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent.find((s) => s.method === 'PUT')?.body).toMatchObject({ settings: { rest: { url: 'https://rag.example.com/?key=1', headers: { 'X-Tenant': 'north' } } } }));
  });
});

describe('people', () => {
  it('tells when nobody signs in, and offers the first administrator', async () => {
    fakeServer({ 'GET /info': info() });
    window.location.hash = '#/people';
    render(<App />);
    expect(await screen.findByText(/Signing in begins when/)).toBeVisible();
    expect(screen.getByLabelText('Setup code')).toBeVisible();
  });

  it('are changed with the version that was read', async () => {
    const person = { id: 'p2', name: 'Onni', email: 'onni@example.com', role: 'viewer', closed: false, version: 4, createdAt: '', updatedAt: '' };
    const sent = fakeServer({ 'GET /info': info({}, 'admin'), 'GET /people': { items: [person], nextCursor: null }, 'PUT /people/p2': { ...person, role: 'auditor' } });
    window.location.hash = '#/people';
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Onni' }));
    type('Level', 'auditor');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent.find((s) => s.method === 'PUT')?.body).toEqual({ name: 'Onni', email: 'onni@example.com', role: 'auditor', closed: false }));
  });
});

describe('the audit log', () => {
  const entry = (change: Partial<AuditEntry>): AuditEntry => ({ id: 1, at: '2026-12-27T10:00:00Z', actorKind: 'person', actorId: 'x', actorName: 'Aino', address: '', action: 'person.changed', targetId: null, targetName: '', details: {}, ...change });

  it('tells the details in the language of the page', () => {
    expect(detailText(entry({ details: { from: 'viewer', to: 'operator' } }), translator('fi'))).toBe('Lukija → Käyttäjä');
    expect(detailText(entry({ details: { modelEvaluation: 'not_allowed' } }), translator('en'))).toBe('Sending to a model: not allowed');
    expect(detailText(entry({ details: { fields: ['url', 'topK'], other: 3 } }), translator('en'))).toBe('Changed: url, topK; other: 3');
  });

  it('has a text for every action that the server writes', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const source = readdirSync('server/src/routes').map((f) => readFileSync(`server/src/routes/${f}`, 'utf8')).join('\n') + readFileSync('server/src/reset-password.ts', 'utf8');
    const actions = [...source.matchAll(/'((?:sign_in|sign_out|setup|person|password|dataset|question|endpoint|judge|run|comparison|demo|installation)(?:\.[a-z_]+)?)'/g)].map((m) => m[1]!).filter((a) => a.includes('.') || a.startsWith('sign'));
    expect(new Set(actions).size).toBeGreaterThan(30);
    expect([...new Set(actions)].filter((a) => !(`audit.${a}` in en))).toEqual([]);
  });

  it('shows older entries when asked', async () => {
    let calls = 0;
    fakeServer({
      'GET /info': info({}, 'auditor'),
      'GET /audit': () => (calls++ ? { items: [entry({ id: 1, targetName: 'Older' })], nextCursor: null } : { items: [entry({ id: 2, targetName: 'Newer' })], nextCursor: 'c' }),
    });
    window.location.hash = '#/audit';
    render(<App />);
    expect(await screen.findByRole('cell', { name: 'Newer' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Show older' }));
    expect(await screen.findByRole('cell', { name: 'Older' })).toBeVisible();
    expect(screen.getByRole('cell', { name: 'Newer' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Show older' })).toBeNull();
  });
});

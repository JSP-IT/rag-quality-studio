// Signs in to the studio through a real Keycloak in a real browser, and out in both directions.
// npm run test:keycloak   (needs Docker, a browser of Playwright and about 1 GB of free memory). First build the image:
// docker compose build. RQS_IMAGE uses another image, and E2E_CHANNEL=chrome the installed Google Chrome.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const secret = () => randomBytes(18).toString('hex');
const image = process.env.RQS_IMAGE ?? 'rag-quality-studio:local';
const client = 'rag-quality-studio';
// Two sites for the browser: a strict cookie does not come along from one to the other.
const home = 'http://rag.localhost:8583';
const auth = 'http://auth.localhost:8584';
const password = secret();
const clientSecret = secret();
const adminPassword = secret();
const adminToken = secret();
const dir = mkdtempSync(join(tmpdir(), 'rqs-keycloak-'));
chmodSync(dir, 0o755);

const person = (name, roles, more = {}) => ({
  username: name,
  enabled: true,
  email: `${name}@example.com`,
  emailVerified: true,
  firstName: name,
  lastName: 'Example',
  credentials: [{ type: 'password', value: password }],
  clientRoles: { [client]: roles },
  ...more,
});
const realm = {
  realm: 'example',
  enabled: true,
  sslRequired: 'none',
  internationalizationEnabled: true,
  supportedLocales: ['en', 'fi'],
  defaultLocale: 'en',
  roles: { client: { [client]: ['viewer', 'auditor', 'operator', 'admin'].map((name) => ({ name })) } },
  users: [person('aino', ['admin']), person('onni', ['viewer', 'auditor']), person('bo', [])],
  clients: [
    {
      clientId: client,
      protocol: 'openid-connect',
      publicClient: false,
      secret: clientSecret,
      standardFlowEnabled: true,
      directAccessGrantsEnabled: false,
      frontchannelLogout: false,
      redirectUris: [`${home}/auth/oidc/callback`],
      attributes: {
        'pkce.code.challenge.method': 'S256',
        'post.logout.redirect.uris': `${home}/`,
        'backchannel.logout.url': 'http://quality:8080/auth/oidc/backchannel-logout',
        'backchannel.logout.session.required': 'true',
      },
      protocolMappers: [
        {
          name: 'roles',
          protocol: 'openid-connect',
          protocolMapper: 'oidc-usermodel-client-role-mapper',
          config: {
            'usermodel.clientRoleMapping.clientId': client,
            'claim.name': `resource_access.${client}.roles`,
            multivalued: 'true',
            'jsonType.label': 'String',
            'id.token.claim': 'true',
          },
        },
      ],
    },
  ],
};
writeFileSync(join(dir, 'realm.json'), JSON.stringify(realm));

const file = join(dir, 'compose.json');
const services = {
  quality: {
    image,
    ports: ['127.0.0.1:8583:8080'],
    read_only: true,
    tmpfs: ['/tmp'],
    environment: {
      DATABASE_PATH: '/tmp/test.db',
      PUBLIC_URL: home,
      ADMIN_TOKEN: adminToken,
      OIDC_ISSUER: `${auth}/realms/example`,
      OIDC_CLIENT_ID: client,
      OIDC_CLIENT_SECRET: clientSecret,
      AUTH_LOCAL_LOGIN: 'false',
    },
  },
  keycloak: {
    image: 'quay.io/keycloak/keycloak:26.8.2',
    command: ['start-dev', '--import-realm', '--http-port=8584'],
    ports: ['127.0.0.1:8584:8584'],
    mem_limit: '1000m',
    // The studio reaches it at the same address as the browser.
    networks: { default: { aliases: ['auth.localhost'] } },
    volumes: [`${join(dir, 'realm.json')}:/opt/keycloak/data/import/realm.json:ro`],
    environment: { KC_BOOTSTRAP_ADMIN_USERNAME: 'admin', KC_BOOTSTRAP_ADMIN_PASSWORD: adminPassword, KC_HOSTNAME: auth, JAVA_OPTS_KC_HEAP: '-Xms64m -Xmx420m' },
  },
};
writeFileSync(file, JSON.stringify({ name: 'rqs-keycloak', services }));
chmodSync(file, 0o600);

const compose = (...args) => execFileSync('docker', ['compose', '-f', file, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const until = async (what, fn, seconds = 180) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await new Promise((r) => setTimeout(r, 500))) if (await fn().catch(() => false)) return;
  throw new Error(`waited in vain for ${what}`);
};
let steps = 0;
const step = async (name, fn) => {
  await fn();
  console.log(`ok ${++steps} - ${name}`);
};

let browser;
let page;
try {
  compose('up', '-d', 'quality', 'keycloak');
  await until('the studio', async () => (await fetch(`${home}/healthz`)).ok);
  await until('Keycloak', async () => (await fetch(`${auth}/realms/example/.well-known/openid-configuration`)).ok);

  /** Changes Keycloak as its administrator does. */
  const admin = async (method, path, body) => {
    const form = new URLSearchParams({ grant_type: 'password', client_id: 'admin-cli', username: 'admin', password: adminPassword });
    const { access_token: token } = await (await fetch(`${auth}/realms/master/protocol/openid-connect/token`, { method: 'POST', body: form })).json();
    const res = await fetch(`${auth}/admin/realms/example${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    assert.ok(res.ok, `${method} ${path}: ${res.status}`);
    return method === 'GET' ? res.json() : null;
  };
  const idOf = async (name) => (await admin('GET', `/users?username=${name}`))[0].id;

  browser = await chromium.launch({ channel: process.env.E2E_CHANNEL });
  const context = await browser.newContext({ locale: 'fi-FI' });
  page = await context.newPage();
  const enter = async (p, name) => {
    await p.locator('#username').fill(name);
    await p.locator('#password').fill(password);
    await p.locator('#kc-login').click();
  };

  await step('a page leads straight to the sign-in in its language and back, and the first administrator needs no setup', async () => {
    await page.goto(`${home}/#/people`);
    await page.waitForURL(`${auth}/**`);
    assert.equal(await page.locator('html').getAttribute('lang'), 'fi');
    await enter(page, 'aino');
    await page.getByRole('heading', { level: 1, name: 'Henkilöt' }).waitFor();
    assert.equal(page.url(), `${home}/#/people`);
    await page.getByRole('row', { name: /aino Example.*Ylläpitäjä/ }).waitFor();
    const session = (await context.cookies(home)).find((c) => c.name === 'rqs_session');
    assert.deepEqual([session.sameSite, session.httpOnly], ['Strict', true]);
    // The strict cookie works also when the page is loaded again.
    await page.reload();
    await page.getByRole('heading', { level: 1, name: 'Henkilöt' }).waitFor();
  });

  await step('an address with a language leads to the page in that language', async () => {
    await page.goto(`${home}/auth/oidc/login?next=%2F%23%2Fruns&lang=en`);
    await page.getByRole('heading', { level: 1, name: 'Runs' }).waitFor();
    assert.equal(page.url(), `${home}/#/runs`);
  });

  await step('signing out here ends the session at Keycloak too', async () => {
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.getByText('You have signed out.').waitFor();
    assert.equal(page.url().split('#')[0], `${home}/`);
    await page.getByRole('link', { name: 'Sign in with single sign-on' }).click();
    await page.locator('#password').waitFor(); // asks again
  });

  await step('the level comes from Keycloak, and a new one is in use after the next sign-in', async () => {
    const other = await (await browser.newContext({ locale: 'en-GB' })).newPage();
    await other.goto(`${home}/#/account`);
    await other.waitForURL(`${auth}/**`);
    await enter(other, 'onni');
    await other.getByRole('definition').filter({ hasText: /^Auditor/ }).waitFor();
    const [{ id: app }] = await admin('GET', `/clients?clientId=${client}`);
    await admin('POST', `/users/${await idOf('onni')}/role-mappings/clients/${app}`, [await admin('GET', `/clients/${app}/roles/operator`)]);
    // Keycloak knows the person still, so nothing is asked.
    await other.goto(`${home}/auth/oidc/login?next=%2F%23%2Faccount`);
    await other.getByRole('definition').filter({ hasText: /^Operator/ }).waitFor();
  });

  await step('a session that is ended in Keycloak ends here at once', async () => {
    await enter(page, 'aino');
    await page.getByRole('navigation', { name: 'Main' }).waitFor();
    await admin('POST', `/users/${await idOf('aino')}/logout`);
    await until('the end of the session', async () => page.evaluate(async () => !(await (await fetch('/api/v1/info')).json()).authenticated), 10);
    // The page goes to Keycloak by itself at most once a minute.
    await context.clearCookies({ name: 'rqs_sso_auto' });
    await page.goto(`${home}/#/datasets`);
    await page.locator('#password').waitFor({ timeout: 10_000 }); // the open page goes back to the sign-in
  });

  await step('an address that Keycloak has not verified does not move to the account', async () => {
    const id = await idOf('onni');
    await admin('PUT', `/users/${id}`, { ...(await admin('GET', `/users/${id}`)), email: 'other@example.com', emailVerified: false });
    const other = await (await browser.newContext({ locale: 'en-GB' })).newPage();
    await other.goto(`${home}/#/account`);
    await other.waitForURL(`${auth}/**`);
    await enter(other, 'onni');
    await other.getByText('onni@example.com').waitFor();
  });

  await step('someone without a level is told so, and gets no session', async () => {
    const other = await (await browser.newContext({ locale: 'en-GB' })).newPage();
    await other.goto(`${home}/`);
    await other.waitForURL(`${auth}/**`);
    const answer = other.waitForResponse((r) => r.url().startsWith(`${home}/auth/oidc/callback`));
    await enter(other, 'bo');
    assert.equal((await answer).status(), 403);
    await other.getByText('You do not have access to this application. Ask your administrator.').waitFor();
    assert.equal((await other.context().cookies(home)).some((c) => c.name === 'rqs_session'), false);
  });

  await step('the audit log and the log of the server have no tokens or codes', async () => {
    const { items } = await (await fetch(`${home}/api/v1/audit?limit=200`, { headers: { Authorization: `Bearer ${adminToken}` } })).json();
    const of = (action) => items.filter((e) => e.action === action);
    assert.ok(of('sign_in').every((e) => e.details.method === 'sso') && of('sign_in').length >= 5);
    assert.deepEqual(of('sign_in.failed').map((e) => e.details.reason), ['no_access']);
    assert.ok(of('sign_out').length >= 2);
    assert.ok(!/eyJ|code=|state=/.test(compose('logs', 'quality')), 'the log has a token or a code');
  });

  console.log(compose('stats', '--no-stream', '--format', '{{.Name}} {{.MemUsage}}').trim());
  console.log(`${steps} steps with Keycloak passed`);
} catch (e) {
  console.error(e.stderr ?? e);
  console.error('at', page?.url().split('?')[0]);
  try {
    console.error(compose('logs', '--tail', '25', 'quality'));
  } catch {
    // It has not started.
  }
  process.exitCode = 1;
} finally {
  await browser?.close();
  compose('down', '--volumes');
  rmSync(dir, { recursive: true, force: true });
}

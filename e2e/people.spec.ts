// People, levels and the audit log, and the language and the theme that are shared under one parent domain. These need a
// server where people sign in, so the file starts one of its own beside the open server of app.spec.ts.
import type { ChildProcess } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { axe, startServer, watchErrors } from './server';

test.skip(Boolean(process.env.E2E_BASE_URL), 'needs the built server');
// The tests go on from each other: the first makes the administrator.
test.describe.configure({ mode: 'serial' });
test.use({ bypassCSP: true });

const port = Number(process.env.E2E_PORT ?? 3312) + 1;
// Browsers take every name under .localhost to this computer.
const url = `http://rag.workbench.localhost:${port}/`;
/** The address of another application under the same parent domain. */
const workbench = `http://workbench.localhost:${port + 20}`;
const PASSWORD = 'a long password';
let server: ChildProcess;

test.beforeAll(async () => {
  server = await startServer(port, { SETUP_CODE: 'browser-test-code', SUMMARY_ORIGIN: workbench });
});
test.afterAll(() => void server?.kill());

async function signIn(page: Page, email: string, password = PASSWORD) {
  await page.goto(url);
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
}
const menu = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name }).click();

test('the first administrator is made with the setup code and adds an operator', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto(url);
  await expect(page.getByRole('heading', { level: 1, name: 'Make the first administrator' })).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await page.getByLabel('Setup code').fill('browser-test-code');
  await page.getByLabel('Name').fill('Aino Example');
  await page.getByLabel('Email address').fill('aino@example.com');
  await page.getByLabel('New password', { exact: true }).fill(PASSWORD);
  await page.getByLabel('New password again').fill(PASSWORD);
  await page.getByRole('button', { name: 'Make administrator' }).click();
  await expect(page.getByRole('link', { name: 'My account: Aino Example' })).toBeVisible();

  await menu(page, 'People');
  await page.getByRole('button', { name: 'Add a person' }).click();
  await page.getByLabel('Name').fill('Onni Example');
  await page.getByLabel('Email address').fill('onni@example.com');
  await page.getByLabel('Level', { exact: true }).selectOption('operator');
  await page.getByLabel('New password').fill(PASSWORD);
  expect(await axe(page)).toEqual([]);
  await page.getByRole('button', { name: 'Add a person' }).click();
  await expect(page.getByRole('row', { name: /Onni Example/ })).toContainText('Operator');
  expect(errors).toEqual([]);
});

test('a program works with a token of its own, until it is revoked', async ({ page, request }) => {
  const errors = watchErrors(page);
  await signIn(page, 'aino@example.com');
  await menu(page, 'People');
  await page.getByRole('button', { name: 'Make a token' }).click();
  await page.getByLabel('Purpose').fill('Nightly check');
  await page.getByLabel('Level of the token').selectOption('operator');
  expect(await axe(page)).toEqual([]);
  await page.getByRole('button', { name: 'Make a token' }).click();
  const token = await page.getByRole('textbox', { name: 'Token “Nightly check”' }).inputValue();
  expect(await axe(page)).toEqual([]);
  // The server listens on 127.0.0.1; only browsers know the names under .localhost.
  const send = (method: string, path: string, data?: object) => request.fetch(`http://127.0.0.1:${port}/api/v1${path}`, { method, data, headers: { Authorization: `Bearer ${token}` } });
  expect((await send('POST', '/datasets', { name: 'By a program' })).status()).toBe(201);
  expect((await send('GET', '/people')).status()).toBe(403);

  await page.getByRole('button', { name: 'I have copied it' }).click();
  expect(await page.content()).not.toContain(token);
  await page.reload();
  await expect(page.getByRole('row', { name: /Nightly check/ })).toContainText('Operator');
  await expect(page.getByRole('row', { name: /Nightly check/ })).not.toContainText('Not used yet');
  page.on('dialog', (d) => void d.accept());
  await page.getByRole('button', { name: 'Revoke the token “Nightly check”' }).click();
  await expect(page.getByText('No tokens.')).toBeVisible();
  expect((await send('GET', '/datasets')).status()).toBe(401);
  await menu(page, 'Audit log');
  await expect(page.getByRole('row', { name: /Program: Nightly check.*Created a dataset/ })).toBeVisible();
  expect(errors).toEqual([]);
});

test('an operator works, and loses the rights when the level changes', async ({ page, browser }) => {
  await signIn(page, 'onni@example.com');
  await expect(page.getByRole('link', { name: 'People' })).toHaveCount(0);
  await menu(page, 'Datasets');
  await page.getByRole('button', { name: 'New dataset' }).click();
  await page.getByLabel('Name').fill('Garden centre FAQ');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('button', { name: 'Add question' })).toBeVisible();
  const dataset = page.url();

  const context = await browser.newContext({ bypassCSP: true });
  const admin = await context.newPage();
  await signIn(admin, 'aino@example.com');
  await menu(admin, 'People');
  await admin.getByRole('button', { name: 'Edit Onni Example' }).click();
  await admin.getByLabel('Level', { exact: true }).selectOption('auditor');
  await admin.getByRole('button', { name: 'Save' }).click();
  await expect(admin.getByRole('row', { name: /Onni Example/ })).toContainText('Auditor');

  // The open page tries what it still shows, is refused and then shows what the new level may do.
  await page.getByRole('button', { name: 'Add question' }).click();
  await page.getByLabel('Question', { exact: true }).fill('When are you open?');
  await page.getByLabel('Source id 1').fill('hours');
  await page.getByRole('button', { name: 'Save' }).first().click();
  await expect(page.getByRole('link', { name: 'Audit log' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add question' })).toHaveCount(0);

  await menu(page, 'Audit log');
  await expect(page.getByRole('row', { name: /Changed a person.*Onni Example.*Operator → Auditor/ })).toBeVisible();
  await expect(page.getByRole('row', { name: /Onni Example.*Created a dataset.*Garden centre FAQ/ })).toBeVisible();

  // Closing the account ends the session at once.
  await admin.getByRole('button', { name: 'Edit Onni Example' }).click();
  await admin.getByLabel('The account is closed').check();
  await admin.getByRole('button', { name: 'Save' }).click();
  await expect(admin.getByRole('row', { name: /Onni Example/ })).toContainText('Closed');
  await page.goto(dataset);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
  await page.getByLabel('Email address').fill('onni@example.com');
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await context.close();
});

test('the password changes on the page of the own account', async ({ page }) => {
  await signIn(page, 'aino@example.com');
  await page.getByRole('link', { name: 'My account: Aino Example' }).click();
  for (const [current, next] of [[PASSWORD, 'another long password'], ['another long password', PASSWORD]] as const) {
    await page.getByLabel('Present password').fill(current);
    await page.getByLabel('New password', { exact: true }).fill(next);
    await page.getByLabel('New password again').fill(next);
    await page.getByRole('button', { name: 'Change password' }).click();
    await expect(page.getByLabel('Present password')).toHaveValue('');
  }
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
});

test('the language and the theme go between two applications of one domain', async ({ context, page }) => {
  const cookie = async () => (await context.cookies()).find((c) => c.name === 'workbench_preferences');
  await signIn(page, 'aino@example.com');
  await page.getByLabel('Language', { exact: true }).first().selectOption('fi');
  expect(await cookie()).toBeUndefined();

  // The start page would make this cookie.
  const share = (value: string) => context.addCookies([{ name: 'workbench_preferences', value, domain: '.workbench.localhost', path: '/' }]);
  await share('language=en&theme=dark&domain=workbench.localhost');
  await page.goto(`${url}#/settings`);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();

  await page.getByLabel('Theme').selectOption('light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(new URLSearchParams((await cookie())!.value).get('theme')).toBe('light');
  expect((await cookie())!.domain).toBe('.workbench.localhost');

  await share('language=fi&theme=dark&domain=workbench.localhost');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('heading', { level: 1, name: 'Asetukset' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

for (const theme of ['light', 'dark'] as const) {
  for (const language of ['en', 'fi'] as const) {
    test(`the pages of people have no accessibility violations and fit on a phone (${theme}, ${language})`, async ({ page, context }) => {
      await context.addCookies([{ name: 'workbench_preferences', value: `language=${language}&theme=${theme}&domain=workbench.localhost`, domain: '.workbench.localhost', path: '/' }]);
      await page.goto(url);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const found = (await axe(page)).map((v) => `sign-in: ${v}`);
      await page.locator('input[type=email]').fill('aino@example.com');
      await page.locator('input[type=password]').fill(PASSWORD);
      await page.locator('button[type=submit]').click();
      await expect(page.getByRole('navigation')).toBeVisible();
      for (const route of ['#/people', '#/audit', '#/account', '#/settings']) {
        await page.goto(`${url}${route}`);
        await page.waitForLoadState('networkidle');
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        found.push(...(await axe(page)).map((v) => `${route}: ${v}`));
        // On a phone only the tables scroll sideways, not the page.
        await page.setViewportSize({ width: 360, height: 800 });
        const width = await page.evaluate(() => document.documentElement.scrollWidth);
        if (width > 360) found.push(`${route}: ${width} px wide on a phone`);
        await page.setViewportSize({ width: 1280, height: 720 });
      }
      expect(found).toEqual([]);
    });
  }
}

test('the start page of another application reads the summary with the session of the person, and nothing else', async ({ page, browser }) => {
  // The browser asks with its own cookies and rules; only the page of the other application is a stand-in.
  const standIn = (p: Page) => p.route(`${workbench}/`, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Start</title>' }));
  const ask = (p: Page, path: string) =>
    p.evaluate(async (address) => {
      try {
        const response = await fetch(address, { credentials: 'include' });
        return { status: response.status, body: (await response.json()) as { items?: { key: string; path: string }[]; keys?: { name: string }[] } };
      } catch {
        return { status: 0, body: {} as { items?: { key: string; path: string }[]; keys?: { name: string }[] } };
      }
    }, `${url}api/v1/${path}`);

  await signIn(page, 'aino@example.com');
  await page.getByRole('button', { name: 'Load demo' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Baseline versus candidate' })).toBeVisible({ timeout: 30_000 });
  await standIn(page);
  await page.goto(`${workbench}/`);
  const { status, body } = await ask(page, 'summary');
  expect(status).toBe(200);
  expect(body.items!.map((i) => i.key)).toEqual(['runs.running', 'quality.hit', 'verdict.failed']);
  expect(body.keys).toBeDefined();
  for (const path of ['runs', 'info', 'people']) expect((await ask(page, path)).status, path).toBe(0);

  // Every address opens a page that shows the same.
  const errors = watchErrors(page);
  for (const item of body.items!) {
    await page.goto(new URL(item.path, url).href);
    await expect(page.getByRole('heading', { level: 1, name: item.key === 'quality.hit' ? /Candidate: reranker v2/ : 'Runs' })).toBeVisible();
  }
  await expect(page.getByRole('button', { name: 'Criteria not met (1)' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('row')).toHaveCount(2);
  expect(await axe(page)).toEqual([]);
  expect(errors).toEqual([]);

  // Without a session the other page can tell that one has to sign in.
  const context = await browser.newContext();
  const other = await context.newPage();
  await standIn(other);
  await other.goto(`${workbench}/`);
  expect((await ask(other, 'summary')).status).toBe(401);
  await context.close();
});

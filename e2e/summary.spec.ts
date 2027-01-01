// The figures that the start page of another application reads in the browser, with a server of its own.
import type { ChildProcess } from 'node:child_process';
import { createServer } from 'node:http';
import { expect, test, type Page } from '@playwright/test';
import { axe, startServer, watchErrors } from './server';

test.skip(Boolean(process.env.E2E_BASE_URL), 'needs the built server');
test.use({ bypassCSP: true });

const port = Number(process.env.E2E_PORT ?? 3312) + 4;
// Two applications under one parent domain. Browsers take every name under .localhost to this computer.
const url = `http://rag.workbench.localhost:${port}/`;
const workbench = `http://workbench.localhost:${port + 1}`;
let server: ChildProcess;
// Really served, because browsers do not let a page from elsewhere ask for an address on this computer.
const startPage = createServer((_req, res) => res.setHeader('Content-Type', 'text/html').end('<!doctype html><title>Start</title>'));

test.beforeAll(async () => {
  startPage.listen(port + 1, '127.0.0.1');
  server = await startServer(port, { SETUP_CODE: 'browser-test-code', SUMMARY_ORIGIN: workbench });
});
test.afterAll(() => {
  server?.kill();
  startPage.close();
});

test('the start page of another application reads the summary with the session of the person, and nothing else', async ({ page, browser }) => {
  // The browser asks with its own cookies and rules.
  const ask = (p: Page, path: string) =>
    p.evaluate(async (address) => {
      try {
        const response = await fetch(address, { credentials: 'include' });
        return { status: response.status, body: (await response.json()) as { items?: { key: string; path: string }[]; keys?: { name: string }[] } };
      } catch {
        return { status: 0, body: {} as { items?: { key: string; path: string }[]; keys?: { name: string }[] } };
      }
    }, `${url}api/v1/${path}`);

  await page.goto(url);
  await page.getByLabel('Setup code').fill('browser-test-code');
  await page.getByLabel('Name').fill('Aino Example');
  await page.getByLabel('Email address').fill('aino@example.com');
  await page.getByLabel('New password', { exact: true }).fill('a long password');
  await page.getByLabel('New password again').fill('a long password');
  await page.getByRole('button', { name: 'Make administrator' }).click();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Overview' }).click();
  await page.getByRole('button', { name: 'Load demo' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Baseline versus candidate' })).toBeVisible({ timeout: 30_000 });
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
  await other.goto(`${workbench}/`);
  expect((await ask(other, 'summary')).status).toBe(401);
  await context.close();
});

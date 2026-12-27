// The pages of single sign-on that need no provider: the button, and what a person sees when the provider does not answer.
// e2e/keycloak.mjs signs in through a real one.
import type { ChildProcess } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { axe, startServer } from './server';

test.skip(Boolean(process.env.E2E_BASE_URL), 'needs the built server');
test.use({ bypassCSP: true });

const port = Number(process.env.E2E_PORT ?? 3312) + 2;
const url = `http://127.0.0.1:${port}/`;
let server: ChildProcess;

test.afterEach(() => void server?.kill());
const start = async (env: Record<string, string>) => {
  // Nothing answers on port 9.
  server = await startServer(port, { PUBLIC_URL: url.slice(0, -1), OIDC_ISSUER: 'http://127.0.0.1:9', OIDC_CLIENT_ID: 'rag-quality-studio', OIDC_CLIENT_SECRET: 'browser-test', ...env });
};

for (const scheme of ['light', 'dark'] as const) {
  test(`is offered beside the setup, and tells when the provider does not answer (${scheme})`, async ({ page }) => {
    await start({ SETUP_CODE: 'browser-test-code', OIDC_PROVIDER_NAME: 'Example' });
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto(url);
    const button = page.getByRole('link', { name: 'Sign in with Example' });
    await expect(button).toBeVisible();
    await expect(page.getByLabel('Setup code')).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.getByLabel('Language').selectOption('fi');
    await page.getByRole('link', { name: 'Kirjaudu: Example' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Kirjautuminen ei onnistunut' })).toBeVisible();
    expect(await axe(page)).toEqual([]);
    await page.getByRole('link', { name: 'Takaisin RAG-laadunvarmistukseen' }).click();
    await expect(page.getByRole('link', { name: 'Kirjaudu: Example' })).toBeVisible();
  });
}

test('is gone to by itself when it is the only way in, but not in a loop', async ({ page }) => {
  await start({ AUTH_LOCAL_LOGIN: 'false' });
  await page.goto(url);
  await expect(page.getByRole('heading', { level: 1, name: 'Signing in did not succeed' })).toBeVisible();
  await page.getByRole('link', { name: 'Back to RAG Quality Studio' }).click();
  await expect(page.getByRole('link', { name: 'Sign in with single sign-on' })).toBeVisible();
  await expect(page.getByLabel('Password')).toHaveCount(0);
  expect(await axe(page)).toEqual([]);
});

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';

const require = createRequire(import.meta.url);
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');

/** Console errors and Content-Security-Policy violations fail the test. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

async function loadDemo(page: Page, language: 'en' | 'fi' = 'en') {
  await page.goto('./');
  if (language === 'fi') await page.getByLabel('Language').selectOption('fi');
  await page.getByRole('button', { name: language === 'fi' ? /Lataa esittely/ : /Load demo/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: language === 'fi' ? 'Perustaso ja ehdokas' : 'Baseline versus candidate' })).toBeVisible({ timeout: 30_000 });
}

async function axe(page: Page): Promise<string[]> {
  await page.addScriptTag({ content: AXE });
  return page.evaluate(async () => {
    const w = window as unknown as { axe: { run: (ctx: Document, opts: object) => Promise<{ violations: { id: string; nodes: { target: string[] }[] }[] }> } };
    const result = await w.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
    return result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
  });
}

test.beforeEach(async ({ page }) => {
  // Each test starts in English and without leftovers in the browser.
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('e2e-started')) {
      localStorage.clear();
      sessionStorage.setItem('e2e-started', '1');
    }
  });
});

test('loads the demo and highlights the regressions of the candidate', async ({ page }) => {
  const errors = watchErrors(page);
  await loadDemo(page);
  const counts = page.getByRole('definition');
  await expect(page.locator('.count-regressed dd')).toHaveText('5');
  await expect(page.locator('.count-improved dd')).toHaveText('3');
  await expect(counts.first()).toBeVisible();
  // Every regressed question is marked with words, not only with colour.
  await expect(page.locator('tr.regressed').filter({ hasText: 'q-003' })).toContainText('Regression');
  await expect(page.getByText('They do not prove that any answer is factually accurate').first()).toBeVisible();
  // Report links carry the chosen language.
  await expect(page.getByRole('link', { name: 'HTML' })).toHaveAttribute('href', /comparisons\/report\?.*format=html&lang=en/);
  expect(errors).toEqual([]);
});

test('shows every page without errors', async ({ page }) => {
  const errors = watchErrors(page);
  await loadDemo(page);
  for (const [name, heading] of [
    ['Datasets', 'Datasets'],
    ['Endpoints', 'Endpoints'],
    ['Runs', 'Runs'],
    ['Settings', 'Settings'],
    ['Overview', 'Overview'],
  ]) {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name }).click();
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  }
  await page.getByRole('link', { name: 'Candidate: reranker v2' }).first().click();
  await expect(page.getByRole('heading', { level: 2, name: '1. Retrieval quality' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: '2. Citation checks' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: '3. Abstention checks' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: '4. Answer evaluation (subjective, model-based)' })).toBeVisible();
  await page.getByRole('button', { name: /Problems/ }).click();
  await expect(page.locator('table.results tbody tr').first()).toBeVisible();
  expect(errors).toEqual([]);
});

test('builds a dataset, a fixture endpoint and a run, and downloads the HTML report', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('./#/datasets');
  await page.getByRole('button', { name: 'New dataset' }).click();
  await page.getByLabel('Name').fill('Garden centre FAQ');
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Garden centre FAQ' })).toBeVisible();

  await page.getByRole('button', { name: 'Add question' }).click();
  await page.getByLabel('Ref', { exact: true }).fill('g-1');
  await page.getByLabel('Question', { exact: true }).fill('When are the opening hours on Sundays?');
  await page.getByLabel('Source id 1').fill('hours#sunday');
  await page.getByRole('button', { name: 'Save' }).first().click();
  await expect(page.getByRole('cell', { name: 'When are the opening hours on Sundays?' })).toBeVisible();

  await page.getByRole('button', { name: 'Add question' }).click();
  await page.getByLabel('Ref', { exact: true }).fill('g-2');
  await page.getByLabel('Question', { exact: true }).fill('What is the CEO <b>salary</b>?');
  await page.getByLabel('Kind').selectOption('abstain');
  await page.getByRole('button', { name: 'Save' }).first().click();
  // Untrusted text is shown as text, never as markup.
  await expect(page.getByRole('cell', { name: 'What is the CEO <b>salary</b>?' })).toBeVisible();

  await page.goto('./#/endpoints/new');
  await page.getByLabel('Name', { exact: true }).fill('Recorded answers');
  await page.getByLabel('Fixture').check();
  await page.getByLabel('Fixture document (JSON)').fill(
    JSON.stringify({
      format: 'rag-quality-studio-fixture',
      formatVersion: 1,
      responses: [
        { match: { ref: 'g-1' }, response: { retrieved: [{ id: 'hours#weekdays' }, { id: 'hours#sunday' }], answer: 'From 10 to 16.', citations: [{ id: 'hours#sunday' }], abstained: false } },
        { match: { ref: 'g-2' }, response: { retrieved: [], answer: "I don't know.", citations: [], abstained: true } },
      ],
    }),
  );
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Test the endpoint' })).toBeVisible();
  await page.getByLabel('Question ref').fill('g-1');
  await page.getByRole('button', { name: 'Send test question' }).click();
  await expect(page.getByText('Response read')).toBeVisible();

  await page.goto('./#/runs/new');
  await page.getByLabel('Dataset').selectOption({ label: 'Garden centre FAQ (2 questions)' });
  await page.getByLabel('Endpoint').selectOption({ label: 'Recorded answers' });
  await page.getByLabel('Label').fill('First try');
  await page.getByRole('button', { name: 'Start run' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /First try/ })).toContainText('Completed', { timeout: 30_000 });
  await expect(page.locator('.big-figure strong')).toHaveText('0.500');

  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'HTML' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^rag-report-first-try-\d{4}-\d{2}-\d{2}\.html$/);
  const html = readFileSync((await file.path())!, 'utf8');
  expect(html).toContain('Garden centre FAQ');
  expect(html).toContain('What is the CEO &lt;b&gt;salary&lt;/b&gt;?');
  expect(html).not.toContain('<b>salary</b>');
  expect(errors).toEqual([]);
});

test('works in Finnish', async ({ page }) => {
  const errors = watchErrors(page);
  await loadDemo(page, 'fi');
  await expect(page.locator('html')).toHaveAttribute('lang', 'fi');
  await expect(page.getByRole('link', { name: 'RAG-laadunvarmistus' })).toBeVisible();
  await expect(page.locator('.count-regressed dt')).toHaveText('Heikkeni');
  await page.getByRole('navigation', { name: 'Päävalikko' }).getByRole('link', { name: 'Aineistot' }).click();
  await expect(page.getByRole('link', { name: 'Demo: Pohjoislahden henkilöstökäsikirjan avustaja' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('works with the keyboard', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('main')).toBeFocused();
});

test.describe('accessibility', () => {
  // axe is injected as an inline script, which the app's Content-Security-Policy rightly blocks.
  test.use({ bypassCSP: true });

  test('the HTML reports have no accessibility violations', async ({ page }) => {
    await loadDemo(page);
    const links = [await page.getByRole('link', { name: 'HTML' }).getAttribute('href')];
    await page.goto('./#/runs');
    await page.getByRole('link', { name: 'Candidate: reranker v2' }).first().click();
    await expect(page.getByRole('heading', { level: 2, name: '1. Retrieval quality' })).toBeVisible();
    links.push(await page.getByRole('link', { name: 'HTML' }).getAttribute('href'));
    const found: string[] = [];
    for (const link of links) {
      const response = await page.request.get(link!);
      expect(response.headers()['content-security-policy']).toContain("default-src 'none'");
      await page.setContent(await response.text());
      found.push(...(await axe(page)).map((v) => `${link}: ${v}`));
    }
    expect(found).toEqual([]);
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    for (const language of ['en', 'fi'] as const) {
      test(`has no accessibility violations (${colorScheme}, ${language})`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await loadDemo(page, language);
        const routes = ['#/compare', '#/', '#/datasets', '#/endpoints', '#/runs', '#/runs/new', '#/settings'];
        const comparison = page.url();
        const found: string[] = [];
        for (const route of [comparison, ...routes.slice(1)]) {
          await page.goto(route.startsWith('#') ? `./${route}` : route);
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
          await page.waitForLoadState('networkidle');
          found.push(...(await axe(page)).map((v) => `${route}: ${v}`));
        }
        // A dataset, an endpoint and a run page with its details open.
        await page.goto('./#/datasets');
        await page.locator('main table a').first().click();
        await page.waitForLoadState('networkidle');
        found.push(...(await axe(page)).map((v) => `dataset: ${v}`));
        await page.goto('./#/endpoints');
        await page.locator('main table a').first().click();
        await page.waitForLoadState('networkidle');
        found.push(...(await axe(page)).map((v) => `endpoint: ${v}`));
        await page.goto('./#/runs');
        await page.locator('main table a').first().click();
        await page.waitForLoadState('networkidle');
        await page.locator('details summary').first().click();
        found.push(...(await axe(page)).map((v) => `run: ${v}`));
        expect(found).toEqual([]);
      });
    }
  }
});

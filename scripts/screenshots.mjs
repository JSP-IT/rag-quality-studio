// Captures the README screenshots in English (docs/screenshots/) and their Finnish twins with the same file names
// (docs/screenshots/fi/): the same views, themes and demo data, in the other language.
//   npm run build
//   node scripts/screenshots.mjs                         starts the built server on port 3312 with an in-memory database
//   node scripts/screenshots.mjs http://127.0.0.1:3312/  uses a server that is already running (its demo is replaced)
// Uses playwright-core and the locally installed Microsoft Edge (BROWSER_CHANNEL=chrome for Google Chrome, or
// BROWSER_CHANNEL=chromium for Playwright's own browser). A second argument takes only the screenshots whose names
// contain it, for example `comparison`.
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = fileURLToPath(new URL('..', import.meta.url));
const shots = fileURLToPath(new URL('../docs/screenshots/', import.meta.url));
const only = process.argv[3] ?? '';
const wanted = (name) => name.includes(only);
await mkdir(`${shots}fi`, { recursive: true });

let server = null;
let base = process.argv[2];
if (!base) {
  base = 'http://127.0.0.1:3312/';
  server = spawn(process.execPath, ['server/dist/index.js'], {
    cwd: root,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: '3312',
      DATABASE_PATH: ':memory:',
      CLIENT_DIR: 'dist',
      // A throwaway key for the screenshots only (32 bytes, base64).
      SECRET_KEY: 'c2NyZWVuc2hvdHMtb25seS1rZXktMzItYnl0ZXMhISE=',
      LOG_LEVEL: 'warn',
    },
  });
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(`${base}healthz`)).ok) break;
    } catch {
      // Not listening yet.
    }
    if (i > 50) throw new Error('The server did not start');
    await new Promise((r) => setTimeout(r, 200));
  }
}

const api = async (method, path, body) => {
  const response = await fetch(`${base}api/v1${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'rag-quality-studio' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  return response.status === 204 ? null : response.json();
};

const problems = [];
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'msedge' });

/** A REST endpoint as people configure one; it is shown, never called. */
const restEndpoint = {
  en: { name: 'Staff assistant API (staging)', description: 'The evaluation endpoint of the staging deployment.' },
  fi: { name: 'Henkilöstöavustajan rajapinta (testi)', description: 'Testiympäristön arviointipäätepiste.' },
};

async function page(language, colorScheme) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: language === 'fi' ? 'fi-FI' : 'en-GB', colorScheme });
  await ctx.addInitScript((lang) => localStorage.setItem('rag-quality-studio.language', lang), language);
  const p = await ctx.newPage();
  p.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && problems.push(`[${language}] console ${m.type()}: ${m.text()}`));
  p.on('pageerror', (e) => problems.push(`[${language}] page error: ${e.message}`));
  return { ctx, page: p };
}

async function save(p, folder, name, element = null) {
  if (!wanted(name)) return;
  await p.evaluate(() => document.querySelectorAll('.toasts').forEach((e) => (e.style.display = 'none')));
  await p.waitForTimeout(300);
  await (element ?? p).screenshot({ path: `${shots}${folder}${name}` });
  console.log('saved', `${folder}${name}`);
}

async function take(language) {
  const folder = language === 'fi' ? 'fi/' : '';
  const demo = await api('POST', '/demo', { language });
  const existing = (await api('GET', '/endpoints?limit=200')).items.find((e) => e.name === restEndpoint[language].name);
  const rest = existing ?? await api('POST', '/endpoints', {
    ...restEndpoint[language],
    adapter: 'rest',
    settings: {
      topK: 10,
      timeoutMs: 20000,
      abstention: { useFlag: true, emptyCitations: false, phrases: language === 'fi' ? ['En tiedä'] : ["I don't know"] },
      rest: { url: 'https://rag-staging.example.com/v1/evaluate', method: 'POST', headers: {}, authHeader: 'Authorization', authPrefix: 'Bearer ' },
    },
  });
  await api('PUT', `/endpoints/${rest.id}/secret`, { secret: 'example-credential-for-screenshots' });

  for (const colorScheme of ['light', 'dark']) {
    const dark = colorScheme === 'dark' ? '-dark' : '';
    const { ctx, page: p } = await page(language, colorScheme);

    await p.goto(`${base}#/compare?baseline=${demo.baselineRunId}&candidate=${demo.candidateRunId}`);
    await p.locator('.count-regressed').waitFor();
    await save(p, folder, `comparison${dark}.png`);
    if (!dark) {
      await p.locator('#cmp-questions').scrollIntoViewIfNeeded();
      await save(p, folder, 'comparison-questions.png', p.locator('section[aria-labelledby="cmp-questions"]'));
    }

    await p.goto(`${base}#/runs/${demo.candidateRunId}`);
    await p.locator('#sec-retrieval').waitFor();
    await save(p, folder, `run${dark}.png`);
    if (!dark) {
      const questions = p.locator('section[aria-labelledby="sec-questions"]');
      await questions.locator('details summary').nth(2).click();
      await save(p, folder, 'run-questions.png', questions);

      await p.goto(base);
      await p.locator('main table').waitFor();
      await save(p, folder, 'overview.png');

      await p.goto(`${base}#/datasets/${demo.datasetId}`);
      await p.locator('main table').waitFor();
      await save(p, folder, 'dataset.png');

      await p.goto(`${base}#/endpoints/${rest.id}`);
      await p.locator('#ep-mapping').waitFor();
      await p.evaluate(() => document.getElementById('ep-request')?.closest('section')?.scrollIntoView());
      await save(p, folder, 'endpoint.png');
    }
    await ctx.close();
  }
}

try {
  await take('en');
  await take('fi');
} finally {
  await browser.close();
  server?.kill();
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}

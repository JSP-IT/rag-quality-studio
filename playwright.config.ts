import { defineConfig, devices } from '@playwright/test';

// Browser tests against the production build served by the real server, with an in-memory database. E2E_PORT changes
// the port (default 3312); E2E_CHANNEL runs an installed browser (for example msedge) instead of the Chromium that
// `npx playwright install chromium` downloads. E2E_BASE_URL tests a server that is already running instead, for
// example the Docker image.
const port = Number(process.env.E2E_PORT ?? 3312);
const external = process.env.E2E_BASE_URL;
const baseURL = external ?? `http://127.0.0.1:${port}/`;

export default defineConfig({
  testDir: 'e2e',
  // The tests share one server and its database, so they run one at a time.
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    locale: 'en-GB',
    timezoneId: 'Europe/Helsinki',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], ...(process.env.E2E_CHANNEL ? { channel: process.env.E2E_CHANNEL } : {}) },
    },
  ],
  webServer: external
    ? undefined
    : {
        command: 'npm run build && node server/dist/index.js',
        url: `${baseURL}healthz`,
        reuseExistingServer: false,
        timeout: 180_000,
        env: {
          HOST: '127.0.0.1',
          PORT: String(port),
          DATABASE_PATH: ':memory:',
          CLIENT_DIR: 'dist',
          // A throwaway key for the tests only (32 bytes, base64).
          SECRET_KEY: 'ZTJlLW9ubHktdGVzdC1rZXktMzItYnl0ZXMtbG9uZyE=',
          LOG_LEVEL: 'warn',
        },
      },
});

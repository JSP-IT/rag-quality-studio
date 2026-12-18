import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 20_000,
    hookTimeout: 30_000,
    // The transport test listens on the one port reserved for tests (55433); run the files one after another.
    fileParallelism: false,
    env: { TZ: 'Europe/Helsinki' },
  },
});

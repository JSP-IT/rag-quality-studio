/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/** The Content-Security-Policy of the web interface; the server sends the same (server/src/app.ts). */
export const CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// The development server proxies the API to the server started with `npm run dev:server` (port 8080, or API_TARGET).
const apiTarget = process.env.API_TARGET ?? 'http://127.0.0.1:8080';

export default defineConfig({
  // Relative asset paths, so the built site works from any path.
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist',
    sourcemap: false,
    // Inline nothing as data: URLs, so the Content-Security-Policy can stay strict.
    assetsInlineLimit: 0,
  },
  server: {
    proxy: { '/api': { target: apiTarget, changeOrigin: false } },
    headers: { 'Content-Security-Policy': CONTENT_SECURITY_POLICY.replace("connect-src 'self'", "connect-src 'self' ws:") },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
    include: ['test/**/*.test.{ts,tsx}'],
    testTimeout: 15_000,
  },
});

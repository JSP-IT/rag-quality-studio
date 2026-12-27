import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/node_modules/**', 'coverage/**', 'release/**', 'playwright-report/**', 'test-results/**', '.local/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['server/**/*.ts'],
    languageOptions: { globals: globals.node },
    rules: { 'no-control-regex': 'off' },
  },
  {
    files: ['scripts/**/*.mjs', 'vite.config.ts', 'playwright.config.ts', 'e2e/**/*.{ts,mjs}'],
    // The screenshot script and the browser tests also run functions inside the browser page.
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
  },
  {
    files: ['public/**/*.js'],
    languageOptions: { globals: globals.browser, sourceType: 'script' },
  },
  {
    files: ['src/**/*.{ts,tsx}', 'test/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      // Everything from datasets and endpoints is untrusted: it is rendered through React, which escapes it. Raw HTML
      // is never inserted.
      'no-restricted-syntax': [
        'error',
        { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: 'Raw HTML is not allowed.' },
        { selector: "MemberExpression[property.name='innerHTML']", message: 'Raw HTML is not allowed.' },
        { selector: "MemberExpression[property.name='outerHTML']", message: 'Raw HTML is not allowed.' },
      ],
    },
  },
  {
    files: ['server/src/eval/**/*.ts'],
    // The metrics are pure: no database, network, adapters or server.
    rules: {
      'no-restricted-imports': ['error', { patterns: ['node:*', '**/db/**', '**/adapters/**', '**/services/**', '**/routes/**', 'fastify'] }],
    },
  },
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
);

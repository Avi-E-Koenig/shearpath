import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import pluginVue from 'eslint-plugin-vue';
import boundaries from './eslint/boundaries.js';

export default tseslint.config(
  { ignores: ['**/node_modules/', '**/dist/', '**/.turbo/', 'spikes/', 'benchmarks/', 'vault/', 'graphify-out/', 'e2e/playwright-report/', 'e2e/test-results/', 'e2e/mcp-output/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['apps/web/**/*.vue'],
    extends: [...pluginVue.configs['flat/recommended']],
    languageOptions: { parserOptions: { parser: tseslint.parser } },
    // vue-tsc checks names; no-undef doesn't know TypeScript or browser globals.
    rules: { 'no-undef': 'off' },
  },
  {
    // ADR 0016 and architecture.md §2: packages reached only through their published APIs.
    files: ['{apps,packages}/**/*.{ts,mts,cts,js,mjs,cjs,vue}'],
    plugins: { shearpath: boundaries },
    rules: { 'shearpath/package-boundaries': 'error' },
  },
  {
    // ADR 0017: packages stay framework-free; NestJS lives only in apps/.
    files: ['packages/**/*.{ts,mts,cts,js,mjs,cjs}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@nestjs/*'],
              message: 'Packages must not depend on NestJS (ADR 0017). Wire them in from apps/ instead.',
            },
          ],
        },
      ],
    },
  },
  {
    // architecture.md §2: solver-adapter knows nothing about the database.
    files: ['packages/solver-adapter/**/*.{ts,mts,cts,js,mjs,cjs}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: ['postgres', 'pg'].map((name) => ({
            name,
            message: 'solver-adapter knows nothing about the database (architecture.md §2).',
          })),
          patterns: [
            {
              group: ['@nestjs/*'],
              message: 'Packages must not depend on NestJS (ADR 0017). Wire them in from apps/ instead.',
            },
          ],
        },
      ],
    },
  },
);

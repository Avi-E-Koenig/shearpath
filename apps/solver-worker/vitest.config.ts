import { defineConfig } from 'vitest/config';

// NestJS injection needs decorator metadata, which Vite 8's Oxc transform emits itself (ADR 0017).
// Tests that need PostgreSQL or the solver image run with vitest.integration.config.ts.
export default defineConfig({
  test: {
    setupFiles: ['reflect-metadata'],
    exclude: ['test/integration/**', 'node_modules/**'],
  },
});

import { defineConfig } from 'vitest/config';

// NestJS injection needs decorator metadata, which Vite 8's Oxc transform emits itself (ADR 0017).
// The live solve, which needs PostgreSQL and the solver image, runs with vitest.live.config.ts.
export default defineConfig({
  test: {
    setupFiles: ['reflect-metadata'],
    exclude: ['test/live/**', 'node_modules/**'],
  },
});

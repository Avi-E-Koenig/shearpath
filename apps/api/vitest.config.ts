import { defineConfig } from 'vitest/config';

// NestJS injection needs decorator metadata, which Vite 8's Oxc transform emits itself (ADR 0017).
// Unit tests only; the database tests are in test/integration (vitest.integration.config.ts).
export default defineConfig({
  test: {
    setupFiles: ['reflect-metadata'],
    include: ['test/**/*.test.ts'],
    exclude: ['test/integration/**'],
  },
});

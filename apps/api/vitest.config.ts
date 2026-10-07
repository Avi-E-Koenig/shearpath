import { defineConfig } from 'vitest/config';

// NestJS injection needs decorator metadata, which Vite 8's Oxc transform emits itself (ADR 0017).
export default defineConfig({
  test: {
    setupFiles: ['reflect-metadata'],
  },
});

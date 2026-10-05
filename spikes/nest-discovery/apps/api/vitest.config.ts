import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// NestJS's injection needs decorator metadata. ADR 0017 named unplugin-swc for it, but
// Vite 8's Oxc transform also emits it: test/decorator-metadata.test.ts passes either way.
export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    setupFiles: ['reflect-metadata'],
    testTimeout: 15_000,
  },
});

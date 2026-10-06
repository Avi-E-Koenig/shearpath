import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// NestJS's injection needs decorator metadata. ADR 0017 named unplugin-swc for it, but
// Vite 8's Oxc transform also emits it: `pnpm test:no-swc` runs the suite without the plugin.
export default defineConfig({
  plugins: process.env.NO_SWC ? [] : [swc.vite({ module: { type: 'es6' } })],
  test: {
    globalSetup: ['./test/global-setup.ts'],
    setupFiles: ['reflect-metadata', './test/env.ts'],
    testTimeout: 15_000,
  },
});

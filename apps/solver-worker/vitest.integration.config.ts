import { defineConfig } from 'vitest/config';

// The worker against PostgreSQL in Docker (@shearpath/db's scratch databases) and the pinned
// solver image, run with `docker run`: CI pulls it after logging in to GHCR.
export default defineConfig({
  test: {
    setupFiles: ['reflect-metadata'],
    include: ['test/integration/**/*.test.ts'],
    testTimeout: 120_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});

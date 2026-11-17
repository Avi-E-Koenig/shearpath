import { defineConfig } from 'vitest/config';

// The REST API end to end against PostgreSQL in Docker, through @shearpath/db's scratch databases.
export default defineConfig({
  test: {
    setupFiles: ['reflect-metadata'],
    include: ['test/integration/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});

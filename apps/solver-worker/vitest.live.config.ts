import { defineConfig } from 'vitest/config';

// The live solve (#34: "a separate smoke test runs one live solve"): the worker against PostgreSQL
// in Docker (@shearpath/db's scratch databases) and the pinned solver image, run with `docker run`.
// CI runs it in the Live solve job, outside the required Backend tests.
export default defineConfig({
  test: {
    setupFiles: ['reflect-metadata'],
    include: ['test/live/**/*.test.ts'],
    testTimeout: 120_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});

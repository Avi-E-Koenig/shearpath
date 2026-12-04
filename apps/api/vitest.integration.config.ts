import { defineConfig } from 'vitest/config';

// The REST API end to end against PostgreSQL in Docker, through @shearpath/db's scratch databases.
export default defineConfig({
  test: {
    setupFiles: ['reflect-metadata'],
    include: ['test/integration/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    // supertest talks plain http, as the local stack does: a Secure cookie would never be sent back.
    // The demo's tests run in demo mode, as the local stack does; sign-in.test.ts turns it off.
    env: { SESSION_COOKIE_SECURE: 'false', DEMO_MODE: 'true' },
  },
});

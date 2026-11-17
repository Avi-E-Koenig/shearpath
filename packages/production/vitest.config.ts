import { defineConfig } from 'vitest/config';

// Unit tests only; the database tests are in test/integration (vitest.integration.config.ts).
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], exclude: ['test/integration/**'] },
});

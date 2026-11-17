import { defineConfig } from 'vitest/config';

// Unit tests only: the adapter knows nothing about the database.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'] },
});

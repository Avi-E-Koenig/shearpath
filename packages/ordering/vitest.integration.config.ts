import { defineConfig } from 'vitest/config';

// Against PostgreSQL in Docker, through @shearpath/db's scratch databases: `pnpm test:integration`.
export default defineConfig({
  test: { include: ['test/integration/**/*.test.ts'], testTimeout: 60_000, hookTimeout: 120_000, fileParallelism: false },
});

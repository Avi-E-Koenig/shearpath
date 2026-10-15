import { defineConfig } from 'vitest/config';

// Every test drives dbmate and pg_dump through Docker, so they are slow and run one file at a time.
export default defineConfig({
  test: { testTimeout: 180_000, hookTimeout: 60_000, fileParallelism: false },
});

import { Test } from '@nestjs/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkerHealth, WorkerModule } from '../src/worker.module.ts';

describe('solver-worker health', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('serves GET /health on HEALTH_PORT until shutdown', async () => {
    vi.stubEnv('HEALTH_PORT', '0');
    const module = await Test.createTestingModule({ imports: [WorkerModule] }).compile();
    await module.init();
    const port = module.get(WorkerHealth).port;

    try {
      expect((await fetch(`http://127.0.0.1:${port}/health`)).status).toBe(200);
    } finally {
      await module.close();
    }
    await expect(fetch(`http://127.0.0.1:${port}/health`)).rejects.toThrow();
  });
});

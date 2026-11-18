import { Test } from '@nestjs/testing';
import type { Database } from '@shearpath/platform';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DATABASE } from '../src/database.ts';
import { SOLVER, SolveLoop } from '../src/solve-loop.ts';
import { WorkerHealth, WorkerModule } from '../src/worker.module.ts';

describe('solver-worker health', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('serves GET /health on HEALTH_PORT until shutdown, healthy while the database answers', async () => {
    vi.stubEnv('HEALTH_PORT', '0');
    let down = false;
    // Stands in for the pool: every query resolves, or rejects while the database is down.
    const db = {
      query: () => (down ? Promise.reject(new Error('connection refused')) : Promise.resolve([])),
      end: () => Promise.resolve(),
    } as unknown as Database;
    const module = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(DATABASE)
      .useValue(db)
      // Health alone: no solver, and no claim loop polling the stand-in pool.
      .overrideProvider(SOLVER)
      .useValue({})
      .overrideProvider(SolveLoop)
      .useValue({})
      .compile();
    await module.init();
    const port = module.get(WorkerHealth).port;

    try {
      expect((await fetch(`http://127.0.0.1:${port}/health`)).status).toBe(200);
      down = true;
      expect((await fetch(`http://127.0.0.1:${port}/health`)).status).toBe(503);
    } finally {
      await module.close();
    }
    await expect(fetch(`http://127.0.0.1:${port}/health`)).rejects.toThrow();
  });

  it('reports unhealthy once the solver failed to start', async () => {
    vi.stubEnv('HEALTH_PORT', '0');
    const db = { query: () => Promise.resolve([]), end: () => Promise.resolve() } as unknown as Database;
    const module = await Test.createTestingModule({ imports: [WorkerModule] })
      .overrideProvider(DATABASE)
      .useValue(db)
      .overrideProvider(SOLVER)
      .useValue({})
      .overrideProvider(SolveLoop)
      .useValue({ broken: "the solver didn't start: spawn ENOENT" })
      .compile();
    await module.init();
    try {
      expect((await fetch(`http://127.0.0.1:${module.get(WorkerHealth).port}/health`)).status).toBe(503);
    } finally {
      await module.close();
    }
  });
});

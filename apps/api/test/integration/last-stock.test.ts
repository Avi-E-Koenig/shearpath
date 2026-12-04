import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { scratchDatabases } from '@shearpath/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule, configureApp } from '../../src/app.module.ts';
import { AUTH_DATABASE, DATABASE } from '../../src/database.ts';
import { seedDemoPlant } from '../../src/seed/demo-plant.ts';
import { draftJob, visitor } from './demo-visitor.ts';

// #34 done-when: two consumptions of the last stock while screen projections lag, exactly one
// wins. Both planners saw the lot's free sheets before either released, as two screens would;
// Inventory decides at the reservation, under serializable transactions (ADR 0004, ADR 0011).

const scratch = scratchDatabases();
let app: INestApplication;

beforeAll(async () => {
  const db = await scratch.migrated();
  const pool = await scratch.pool(db, 'shearpath_app');

  const authPool = await scratch.pool(db, 'shearpath_auth');
  await seedDemoPlant(pool);
  const module = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(DATABASE).useValue(pool).overrideProvider(AUTH_DATABASE).useValue(authPool).compile();
  app = module.createNestApplication();
  configureApp(app);
  await app.init();
});

afterAll(async () => {
  await app.close();
  await scratch.cleanUp();
});

describe('two consumptions of the last stock', () => {
  it('two jobs released at once for the last sheets of a lot: exactly one is reserved', async () => {
    const v = await visitor(app);
    // A lot of 3 sheets, and two jobs whose layouts take 2 each: only one can have them.
    const first = await draftJob(v, 'A', { sheets: 3 });
    const second = await draftJob(v, 'B', { lotId: first.lotId });
    const lots = (await v.agent.get('/api/v1/inventory/lots').expect(200)).body as { id: string; free: number }[];
    expect(lots.find((lot) => lot.id === first.lotId)).toMatchObject({ free: 3 });

    const precomputed = async (cuttingJobId: string) =>
      ((await v.agent.get(`/api/v1/planning/cutting-jobs/${cuttingJobId}`).expect(200)).body as { candidates: { id: string; source: string }[] }).candidates.find(
        (candidate) => candidate.source === 'precomputed',
      )!.id;
    const [a, b] = await Promise.all([precomputed(first.cuttingJobId), precomputed(second.cuttingJobId)]);
    const releases = await Promise.all([
      v.post(`/planning/cutting-jobs/${first.cuttingJobId}/release`, { candidateId: a }, 200),
      v.post(`/planning/cutting-jobs/${second.cuttingJobId}/release`, { candidateId: b }, 200),
    ]);

    const outcomes = releases.map((release) => (release as { reservation: { status: string; refusal?: { code: string } } }).reservation);
    expect(outcomes.filter((reservation) => reservation.status === 'reserved')).toHaveLength(1);
    expect(outcomes.filter((reservation) => reservation.status === 'awaiting')).toEqual([
      expect.objectContaining({ refusal: expect.objectContaining({ code: 'insufficient-free-stock' }) }),
    ]);
    const after = (await v.agent.get('/api/v1/inventory/lots').expect(200)).body as { id: string; reserved: number; free: number }[];
    expect(after.find((lot) => lot.id === first.lotId)).toMatchObject({ reserved: 2, free: 1 });
  });
});

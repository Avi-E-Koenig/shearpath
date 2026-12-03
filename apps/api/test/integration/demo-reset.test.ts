import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { psql, scratchDatabases } from '@shearpath/db';
import { claimSolveJob, completeSolveJob } from '@shearpath/planning';
import { type Database, sql } from '@shearpath/platform';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule, configureApp } from '../../src/app.module.ts';
import { AUTH_DATABASE, DATABASE } from '../../src/database.ts';
import { resetDemo, seedDemoPlant } from '../../src/seed/demo-plant.ts';
import { draftJob, visitor } from './demo-visitor.ts';

// The demo reset (ADR 0015, #34 done-when): a reset during a running solve leaves the new
// workspace clean and the old one fenced. The old workspace is driven over REST as a visitor
// would; the solver worker's side runs as shearpath_solver.

const scratch = scratchDatabases();
const certificate = readFileSync(new URL('../../../../packages/solver-adapter/precomputed/two-order-demo/certificate.csv', import.meta.url), 'utf8');
const solverCommit = '43e3071eb34a06451f9823452b581f77d537359e';
const lease = { leaseSeconds: 30 };

let app: INestApplication;
let appPool: Database;
let authPool: Database;
let solver: Database;
let admin: Database;
let dbName: string;

beforeAll(async () => {
  const db = await scratch.migrated();
  dbName = db;
  appPool = await scratch.pool(db, 'shearpath_app');

  authPool = await scratch.pool(db, 'shearpath_auth');
  solver = await scratch.pool(db, 'shearpath_solver');
  admin = await scratch.pool(db, 'postgres');
  const module = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(DATABASE).useValue(appPool).overrideProvider(AUTH_DATABASE).useValue(authPool).compile();
  app = module.createNestApplication();
  configureApp(app);
  await app.init();
});

afterAll(async () => {
  await app.close();
  await scratch.cleanUp();
});

/** Rows of a workspace in a table, counted as the superuser; the table names are this file's own. */
const count = async (table: string, workspaceId: string) =>
  Number((await psql(dbName, `SELECT count(*) FROM ${table} WHERE workspace_id = '${workspaceId}'`)).trim());

describe('a demo reset during a running solve (ADR 0015)', () => {
  it('leaves the new workspace clean and the old one fenced', async () => {
    const { workspaceId: first } = await seedDemoPlant(appPool);
    const old = await visitor(app);
    expect(old.workspaceId).toBe(first);
    const { cuttingJobId: running } = await draftJob(old, 'A');
    const { cuttingJobId: queued } = await draftJob(old, 'B');
    await old.post(`/planning/cutting-jobs/${running}/solve`, { mode: 'background' }, 202);
    const claimed = (await claimSolveJob(solver, lease))!;
    expect(claimed.cuttingJobId).toBe(running);
    await old.post(`/planning/cutting-jobs/${queued}/solve`, { mode: 'background' }, 202);

    const { workspaceId: next, retired } = await resetDemo(appPool);
    expect(retired).toEqual([first]);

    // The old visitor is refused, and their session rejoins the new workspace.
    expect((await old.agent.get('/api/v1/ordering/orders').expect(409)).body.code).toBe('workspace-retired');
    expect((await old.agent.get('/api/v1/session').expect(200)).body).toMatchObject({ workspaceId: next });

    // The running solve finishes into the old workspace only; the queued one is no longer claimed.
    const outcome = await completeSolveJob(solver, { ...claimed, certificateCsv: certificate, solverCommit, stopReason: 'finished' });
    expect(outcome).toMatchObject({ outcome: 'saved' });
    expect(await claimSolveJob(solver, lease)).toBeUndefined();
    const solverCandidates = await admin.query<{ workspace_id: string }>(
      sql`select workspace_id from planning.layout_candidate where source = 'solver'`,
    );
    expect(solverCandidates.map((row) => row.workspace_id)).toEqual([first]);

    // The new workspace has its plant and nothing else.
    for (const table of ['inventory.lot', 'ordering.order', 'planning.cutting_job', 'planning.solve_job', 'planning.layout_candidate', 'platform.outbox_event']) {
      expect(await count(table, next), table).toBe(0);
    }
    const fresh = await visitor(app);
    expect(fresh.workspaceId).toBe(next);
    expect((await fresh.agent.get('/api/v1/ledger/locations').expect(200)).body).toHaveLength(8);
    expect((await fresh.agent.get('/api/v1/planning/cutting-profiles').expect(200)).body).toHaveLength(1);
    const stations = (await fresh.agent.get('/api/v1/production/stations').expect(200)).body as { code: string }[];
    expect(stations.map((station) => station.code)).toEqual(['folding', 'guillotine']);

    // The old workspace learns it was retired, on `workspace`.
    const retiredEvents = await admin.query<{ payload: unknown; topics: string[] }>(
      sql`select payload, topics from platform.outbox_event where workspace_id = ${first} and type = 'WorkspaceRetired'`,
    );
    expect(retiredEvents).toEqual([{ payload: { replacedBy: next }, topics: ['workspace'] }]);
  });

  it('retires nothing twice: a second reset retires only the workspace the first one made', async () => {
    const before = await admin.query<{ id: string }>(sql`select id from platform.workspace where fictional and retired_at is null`);
    const { workspaceId, retired } = await resetDemo(appPool);
    expect(retired).toEqual(before.map((row) => row.id));
    const active = await admin.query<{ id: string }>(sql`select id from platform.workspace where fictional and retired_at is null`);
    expect(active.map((row) => row.id)).toEqual([workspaceId]);
  });

  it('leaves exactly one active demo workspace when two resets overlap', async () => {
    const [a, b] = await Promise.all([resetDemo(appPool), resetDemo(appPool)]);
    expect([...a.failed, ...b.failed]).toEqual([]);
    const active = await admin.query<{ id: string }>(sql`select id from platform.workspace where fictional and retired_at is null`);
    expect(active).toHaveLength(1);
    expect([a.workspaceId, b.workspaceId]).toContain(active[0]!.id);
  });
});

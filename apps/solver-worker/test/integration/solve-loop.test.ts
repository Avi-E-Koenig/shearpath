import { tmpdir } from 'node:os';
import { scratchDatabases } from '@shearpath/db';
import { recordIntake } from '@shearpath/inventory';
import { approveOrder, importOrders, listOrders } from '@shearpath/ordering';
import { createCuttingJob, createCuttingProfile, getCuttingJob, requestSolve } from '@shearpath/planning';
import { inUnitOfWork, type WorkspaceTx } from '@shearpath/platform';
import { createLocation } from '@shearpath/stock-ledger';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { SolveLoop, type SolverSetup } from '../../src/solve-loop.ts';

// The worker end to end (ADR 0010): a solve requested as shearpath_app is claimed by the loop as
// shearpath_solver, solved by the pinned PackingSolver image, validated and saved as a candidate.
// The solver runs through `docker run`, with the temp folder mounted at the same path.

const SOLVER_COMMIT = '43e3071eb34a06451f9823452b581f77d537359e';
const image = `ghcr.io/avi-e-koenig/shearpath-solver:${SOLVER_COMMIT}`;
const solver: SolverSetup = {
  command: (args) => ({ file: 'docker', args: ['run', '--rm', '-v', `${tmpdir()}:${tmpdir()}`, image, ...args] }),
  commit: SOLVER_COMMIT,
};

const scratch = scratchDatabases();
afterAll(() => scratch.cleanUp());

const line = { material: 'aluminium', thickness: 2, unit: 'mm', rotationAllowed: true };
const orders = [
  { sourceOrderId: 'O-101', sourceRevision: '1', customer: 'Fictional Fabrication Ltd', items: [{ ...line, sourceLineId: 'O-101-1', width: 500, length: 500, quantity: 8 }] },
  { sourceOrderId: 'O-102', sourceRevision: '1', customer: 'Imaginary Interiors', items: [{ ...line, sourceLineId: 'O-102-1', width: 300, length: 500, quantity: 6 }] },
];

describe('the solve loop with the pinned solver', () => {
  it('solves the two-order demo live and saves the solver’s layout as a candidate', async () => {
    vi.stubEnv('SOLVER_POLL_MS', '100');
    const db = await scratch.migrated();
    const app = await scratch.pool(db, 'shearpath_app');
    const workspace = await scratch.workspace(db);
    const run = <T>(work: (tx: WorkspaceTx) => Promise<T>) => inUnitOfWork(app, workspace, work);
    const rack = await run((tx) => createLocation(tx, { code: 'rack-a1', name: 'Raw warehouse rack A1', type: 'warehouse' }));
    const { lotId } = await run((tx) =>
      recordIntake(tx, { locationId: rack, sheets: 10, material: 'aluminium', thicknessMm: 2, widthMm: 1000, lengthMm: 1500 }),
    );
    const { records } = await run((tx) => importOrders(tx, { sourceSystem: 'fictional-erp', transport: 'api', orders }));
    for (const record of records) await run((tx) => approveOrder(tx, { orderId: record.orderId! }));
    const [panels, blanks] = (await run((tx) => listOrders(tx))).map((order) => order.items[0]!.orderItemId) as [string, string];
    const { cuttingProfileRevisionId } = await run((tx) =>
      createCuttingProfile(tx, { name: 'Demo: zero trim, zero kerf', kerfMm: 0, edgeTrimMm: 0, stages: 3, firstCut: 'any' }),
    );
    const items = [
      { orderItemId: panels, route: 'cut-fold' as const },
      { orderItemId: blanks, route: 'cut' as const },
    ];
    const { cuttingJobId } = await run((tx) => createCuttingJob(tx, { cuttingProfileRevisionId, lotId, items }));
    await run((tx) => requestSolve(tx, { cuttingJobId }));

    const loop = new SolveLoop(await scratch.pool(db, 'shearpath_solver'), solver);
    loop.onApplicationBootstrap();
    try {
      await vi.waitFor(async () => expect((await run((tx) => getCuttingJob(tx, cuttingJobId))).solves[0]!.state).toBe('done'), {
        timeout: 90_000,
        interval: 250,
      });
    } finally {
      await loop.onApplicationShutdown();
      vi.unstubAllEnvs();
    }

    const job = await run((tx) => getCuttingJob(tx, cuttingJobId));
    const [precomputed, live] = job.candidates;
    expect(job.solves[0]).toMatchObject({ state: 'done', attempts: 1, stopReason: 'finished', solverCommit: SOLVER_COMMIT, candidateId: live!.id });
    expect(live).toMatchObject({ source: 'solver', solverCommit: SOLVER_COMMIT, sheets: 2 });
    // The solver is deterministic on the demo: the live layout is the pinned one (ADR 0009).
    expect(live!.layout).toEqual(precomputed!.layout);
  });
});

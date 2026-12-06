import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { scratchDatabases } from '@shearpath/db';
import { recordIntake } from '@shearpath/inventory';
import { approveOrder, importOrders, listOrders } from '@shearpath/ordering';
import { createCuttingJob, createCuttingProfile, getCuttingJob, plannedOrderItems, requestSolve } from '@shearpath/planning';
import { inUnitOfWork, type WorkspaceTx } from '@shearpath/platform';
import { createLocation } from '@shearpath/stock-ledger';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { SolveLoop, type SolverSetup } from '../../src/solve-loop.ts';

// The worker end to end (ADR 0010): a solve requested as shearpath_app is claimed by the loop as
// shearpath_solver, solved by the pinned PackingSolver image, validated and saved as a candidate.
// The solver runs through `docker run`, with the temp folder mounted at the same path, at the
// commit the worker's image pins. Killing `docker run` leaves its container running, so each is
// labelled and removed afterwards.

const dockerfile = readFileSync(new URL('../../Dockerfile', import.meta.url), 'utf8');
const SOLVER_COMMIT = /^ARG SOLVER_COMMIT=([0-9a-f]{40})$/m.exec(dockerfile)![1]!;
const image = `ghcr.io/avi-e-koenig/shearpath-solver:${SOLVER_COMMIT}`;
const label = 'shearpath.test=solve-loop';
const solver: SolverSetup = {
  command: (args) => ({ file: 'docker', args: ['run', '--rm', '--label', label, '-v', `${tmpdir()}:${tmpdir()}`, image, ...args] }),
  commit: SOLVER_COMMIT,
};

const scratch = scratchDatabases();
afterAll(async () => {
  const left = execFileSync('docker', ['ps', '-q', '--filter', `label=${label}`], { encoding: 'utf8' }).split('\n').filter(Boolean);
  if (left.length > 0) execFileSync('docker', ['rm', '-f', ...left]);
  await scratch.cleanUp();
});

const line = { material: 'aluminium', thickness: 2, unit: 'mm', rotationAllowed: true };
const orders = [
  { sourceOrderId: 'O-101', sourceRevision: '1', customer: 'Fictional Fabrication Ltd', items: [{ ...line, sourceLineId: 'O-101-1', width: 500, length: 500, quantity: 8 }] },
  { sourceOrderId: 'O-102', sourceRevision: '1', customer: 'Imaginary Interiors', items: [{ ...line, sourceLineId: 'O-102-1', width: 300, length: 500, quantity: 6 }] },
];

/** Solves the two-order demo live under a cutting profile, and returns the job once its solve is done. */
async function solveDemoLive(profile: { readonly name: string; readonly kerfMm: number; readonly edgeTrimMm: number }) {
  vi.stubEnv('SOLVER_POLL_MS', '100');
  const db = await scratch.migrated();
  const app = await scratch.pool(db, 'shearpath_app');
  const workspace = await scratch.workspace(db);
  const run = <T>(work: (tx: WorkspaceTx) => Promise<T>) => inUnitOfWork(app, workspace, work);
  const rack = await run((tx) => createLocation(tx, { code: 'rack-a1', name: 'Raw warehouse rack A1', type: 'warehouse' }));
  const { lotId } = await run((tx) =>
    recordIntake(tx, { locationId: rack, sheets: 10, material: 'aluminium', thicknessMm: 2, widthMm: 1000, lengthMm: 1500 }),
  );
  const { records } = await run((tx) => importOrders(tx, { sourceSystem: 'fictional-erp', transport: 'api', orders }, { plannedOrderItems }));
  for (const record of records) await run((tx) => approveOrder(tx, { orderId: record.orderId! }));
  const [panels, blanks] = (await run((tx) => listOrders(tx))).map((order) => order.items[0]!.orderItemId) as [string, string];
  const { cuttingProfileRevisionId } = await run((tx) => createCuttingProfile(tx, { ...profile, stages: 3, firstCut: 'any' }));
  const items = [
    { orderItemId: panels, route: 'cut-fold' as const },
    { orderItemId: blanks, route: 'cut' as const },
  ];
  const { cuttingJobId } = await run((tx) => createCuttingJob(tx, { cuttingProfileRevisionId, lotId, items }));
  await run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId }));

  const loop = new SolveLoop(await scratch.pool(db, 'shearpath_solver'), solver);
  loop.onApplicationBootstrap();
  try {
    await vi.waitFor(async () => expect((await run((tx) => getCuttingJob(tx, cuttingJobId))).solves[0]!.state).not.toMatch(/queued|running/), {
      timeout: 90_000,
      interval: 250,
    });
  } finally {
    await loop.onApplicationShutdown();
    vi.unstubAllEnvs();
  }
  return run((tx) => getCuttingJob(tx, cuttingJobId));
}

describe('the solve loop with the pinned solver', () => {
  it('solves the two-order demo live and saves the solver’s layout as a candidate', async () => {
    const job = await solveDemoLive({ name: 'Demo: zero trim, zero kerf', kerfMm: 0, edgeTrimMm: 0 });
    const live = job.candidates.find((candidate) => candidate.source === 'solver');
    expect(job.solves[0]).toMatchObject({ state: 'done', attempts: 1, stopReason: 'finished', solverCommit: SOLVER_COMMIT, candidateId: live!.id });
    // Saved means it passed independent validation. The layout itself can differ from the pinned
    // one between runs (same sheets, pieces arranged differently), so only its size is checked.
    expect(live).toMatchObject({ solverCommit: SOLVER_COMMIT, sheets: 2 });
  });

  it('solves it with a 3 mm kerf and a 10 mm edge trim, and the layout passes validation', async () => {
    const job = await solveDemoLive({ name: 'Kerf 3 mm, trim 10 mm', kerfMm: 3, edgeTrimMm: 10 });
    const live = job.candidates.find((candidate) => candidate.source === 'solver');
    expect(job.solves[0]).toMatchObject({ state: 'done', candidateId: live!.id });
    // Kerf and trim leave no room for the zero-cut demo's two sheets.
    expect(live!.sheets).toBeGreaterThan(2);
  });
});

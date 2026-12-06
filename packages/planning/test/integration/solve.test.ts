import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { psql, scratchDatabases } from '@shearpath/db';
import { recordIntake, reserve } from '@shearpath/inventory';
import { approveOrder, importOrders, listOrders } from '@shearpath/ordering';
import { DomainRefusal, inUnitOfWork, sql, type WorkspaceTx } from '@shearpath/platform';
import { createLocation } from '@shearpath/stock-ledger';
import { afterAll, describe, expect, it } from 'vitest';
import {
  abandonSolveAttempt,
  claimSolveJob,
  completeSolveJob,
  createCuttingJob,
  createCuttingProfile,
  failSolveJob,
  getCuttingJob,
  MAX_SOLVE_ATTEMPTS,
  releaseCuttingJob,
  releaseSolveAttempt,
  renewSolveLease,
  requestSolve,
  plannedOrderItems,
} from '../../src/index.ts';

// The solve queue (ADR 0010) through Planning's published API: the planner's request as
// shearpath_app, and the worker's claim, renewal and result as shearpath_solver. The queue is shared
// by every workspace in a database, so each test gets a database of its own.

const scratch = scratchDatabases();
afterAll(() => scratch.cleanUp());

// PackingSolver's own layout for the two-order demo, as a live solve of it would write it.
const demoCertificate = readFileSync(new URL('../../../solver-adapter/precomputed/two-order-demo/certificate.csv', import.meta.url), 'utf8');
const solverCommit = '43e3071eb34a06451f9823452b581f77d537359e';
const lease = { leaseSeconds: 30 };

const line = { material: 'aluminium', thickness: 2, unit: 'mm', rotationAllowed: true };
const orders = [
  { sourceOrderId: 'O-101', sourceRevision: '1', customer: 'Fictional Fabrication Ltd', items: [{ ...line, sourceLineId: 'O-101-1', width: 500, length: 500, quantity: 8 }] },
  { sourceOrderId: 'O-102', sourceRevision: '1', customer: 'Imaginary Interiors', items: [{ ...line, sourceLineId: 'O-102-1', width: 300, length: 500, quantity: 6 }] },
];

/** A database of its own, with a pool for the api's role and one for the worker's. */
async function database() {
  const db = await scratch.migrated();
  const app = await scratch.pool(db, 'shearpath_app');
  const solver = await scratch.pool(db, 'shearpath_solver');

  /** A new workspace at demo step 3: the two orders accepted and a draft cutting job for them. */
  async function draftJob() {
    const workspace = await scratch.workspace(db);
    const run = <T>(work: (tx: WorkspaceTx) => Promise<T>) => inUnitOfWork(app, workspace, work);
    const rack = await run((tx) => createLocation(tx, { code: 'rack-a1', name: 'Raw warehouse rack A1', type: 'warehouse' }));
    const { lotId } = await run((tx) =>
      recordIntake(tx, { locationId: rack, sheets: 10, material: 'aluminium', thicknessMm: 2, widthMm: 1000, lengthMm: 1500 }),
    );
    const { records } = await run((tx) => importOrders(tx, { sourceSystem: 'fictional-erp', transport: 'api', orders }, { plannedOrderItems }));
    for (const record of records) await run((tx) => approveOrder(tx, { orderId: record.orderId! }));
    const [panels, blanks] = (await run((tx) => listOrders(tx))).map((order) => order.items[0]!.orderItemId) as [string, string];
    const { cuttingProfileRevisionId } = await run((tx) =>
      createCuttingProfile(tx, { name: 'Demo: zero trim, zero kerf', kerfMm: 0, edgeTrimMm: 0, stages: 3, firstCut: 'any' }),
    );
    const items = [
      { orderItemId: panels, route: 'cut-fold' as const },
      { orderItemId: blanks, route: 'cut' as const },
    ];
    const job = await run((tx) => createCuttingJob(tx, { cuttingProfileRevisionId, lotId, items }));
    return { workspace, run, cuttingJobId: job.cuttingJobId, precomputed: job.candidates[0]!.candidateId, panels, blanks };
  }

  /** The payloads of a workspace's events of one type, read back as the superuser. */
  const events = async (workspace: string, type: string) =>
    (await psql(db, `SELECT payload FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = '${type}' ORDER BY id`))
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((row) => JSON.parse(row) as Record<string, unknown>);

  return { db, app, solver, draftJob, events };
}

const refusalOf = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => (error instanceof DomainRefusal ? error.refusal.code : Promise.reject(error)),
  );

describe('requesting a live solve (demo step 3, re-solve)', () => {
  it('queues a solve of a draft job with a snapshot of its instance, and shows it on the job', async () => {
    const { db, draftJob, events } = await database();
    const { workspace, run, cuttingJobId, panels, blanks } = await draftJob();

    const { solveJobId, settings } = await run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId }));
    expect(settings).toEqual({ mode: 'interactive', stopMethod: 'auto' });
    expect((await run((tx) => getCuttingJob(tx, cuttingJobId))).solves).toEqual([
      { id: solveJobId, state: 'queued', attempts: 0, settings, createdAt: expect.any(String) },
    ]);
    expect(JSON.parse(await psql(db, `SELECT instance FROM planning.solve_job WHERE id = '${solveJobId}'`))).toEqual({
      sheet: { widthMm: 1000, lengthMm: 1500, count: 10 },
      items: [
        { id: panels, widthMm: 500, lengthMm: 500, quantity: 8, rotationAllowed: true },
        { id: blanks, widthMm: 300, lengthMm: 500, quantity: 6, rotationAllowed: true },
      ],
      stages: 3,
      kerfMm: 0,
      edgeTrimMm: 0,
      firstCut: 'any',
    });
    expect(await events(workspace, 'SolveRequested')).toEqual([{ cuttingJobId, solveJobId }]);
  });

  it('refuses a second solve while one is open, a solve of a released job, and one of no job', async () => {
    const { draftJob } = await database();
    const draft = await draftJob();
    const { settings } = await draft.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: draft.cuttingJobId, settings: { mode: 'background', timeLimitSeconds: 600 } }));
    expect(settings).toEqual({ mode: 'background', stopMethod: 'auto', timeLimitSeconds: 600 });
    expect(await refusalOf(draft.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: draft.cuttingJobId })))).toBe('solve-in-progress');
    expect(await refusalOf(draft.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: crypto.randomUUID() })))).toBe('cutting-job-not-found');

    // Two requests at once with different keys: one queues, the other is refused.
    const raced = await draftJob();
    const race = () => refusalOf(raced.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: raced.cuttingJobId })));
    expect((await Promise.all([race(), race()])).sort()).toEqual(['solve-in-progress', undefined].sort());

    const released = await draftJob();
    await released.run((tx) => releaseCuttingJob(tx, { cuttingJobId: released.cuttingJobId, candidateId: released.precomputed }));
    expect(await refusalOf(released.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: released.cuttingJobId })))).toBe('cutting-job-already-released');
  });
});

describe('what a solve may be asked of', () => {
  it('stores a minimum run and memory the planner set, and refuses ones the settings or the workers can’t meet', async () => {
    const { draftJob } = await database();
    const contradicted = await draftJob();
    const ask = (settings: Parameters<typeof requestSolve>[1]['settings']) => contradicted.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: contradicted.cuttingJobId, settings }));
    expect(await refusalOf(ask({ stopMethod: 'fixed', minimumSeconds: 30 }))).toBe('solve-settings-conflict');
    expect(await refusalOf(ask({ minimumSeconds: 61, timeLimitSeconds: 60 }))).toBe('solve-settings-conflict');
    // The demo job is small: its size class caps it at 120 s unless the planner sets a time limit.
    expect(await refusalOf(ask({ minimumSeconds: 121 }))).toBe('solve-settings-conflict');
    const roomy = (settings: Parameters<typeof requestSolve>[1]['settings'], largestSolveMb: number) =>
      contradicted.run((tx) => requestSolve(tx, { largestSolveMb, cuttingJobId: contradicted.cuttingJobId, settings }));
    expect(await refusalOf(roomy({ memoryMb: 1025 }, 1024))).toBe('solve-memory-too-large');
    const { settings, solveJobId } = await roomy({ minimumSeconds: 60, timeLimitSeconds: 60, memoryMb: 1024 }, 1024);
    expect(settings).toEqual({ mode: 'interactive', stopMethod: 'auto', minimumSeconds: 60, timeLimitSeconds: 60, memoryMb: 1024 });
    const { solves } = await contradicted.run((tx) => getCuttingJob(tx, contradicted.cuttingJobId));
    expect(solves).toContainEqual(expect.objectContaining({ id: solveJobId, settings }));
  });

  it('refuses a solve when every sheet of the lot is reserved', async () => {
    const { draftJob } = await database();
    const draft = await draftJob();
    const { lotId } = (await draft.run((tx) => getCuttingJob(tx, draft.cuttingJobId)));
    await draft.run((tx) => reserve(tx, { lotId, sheets: 10, cuttingJobId: crypto.randomUUID() }));
    expect(await refusalOf(draft.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: draft.cuttingJobId })))).toBe('lot-has-no-free-sheets');
  });

  it('solves for a profile with kerf and edge trim, and refuses one finer than the solver’s tenth of a millimetre', async () => {
    const { db, draftJob } = await database();
    const draft = await draftJob();
    await psql(db, `UPDATE planning.cutting_profile_revision SET kerf_mm = 3, edge_trim_mm = 10 WHERE workspace_id = '${draft.workspace}'`);
    const { solveJobId } = await draft.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: draft.cuttingJobId }));
    expect(JSON.parse(await psql(db, `SELECT instance FROM planning.solve_job WHERE id = '${solveJobId}'`))).toMatchObject({ kerfMm: 3, edgeTrimMm: 10 });

    const finer = await draftJob();
    await psql(db, `UPDATE planning.cutting_profile_revision SET kerf_mm = 3.25 WHERE workspace_id = '${finer.workspace}'`);
    expect(await refusalOf(finer.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: finer.cuttingJobId })))).toBe('profile-not-supported');
  });

  it('refuses a solve when the edge trim leaves no room: none of the sheet, or too little for an item either way', async () => {
    const { db, draftJob } = await database();
    // The demo's sheets are 1000 × 1500 mm; its largest item is a 500 × 500 mm panel.
    const trimmed = async (edgeTrimMm: number) => {
      const draft = await draftJob();
      await psql(db, `UPDATE planning.cutting_profile_revision SET edge_trim_mm = ${edgeTrimMm} WHERE workspace_id = '${draft.workspace}'`);
      return draft.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: draft.cuttingJobId }));
    };
    expect(await refusalOf(trimmed(500))).toBe('profile-not-supported');
    expect(await refusalOf(trimmed(250.5))).toBe('profile-not-supported');
    await expect(trimmed(250)).resolves.toMatchObject({ solveJobId: expect.any(String) });
  });

  it('refuses a solve once the demand it planned is no longer accepted', async () => {
    const { db, draftJob } = await database();
    const draft = await draftJob();
    // Release A has no command that withdraws accepted demand yet, so the superuser stands in for one.
    await psql(db, `UPDATE ordering."order" SET status = 'rejected' WHERE workspace_id = '${draft.workspace}'`);
    expect(await refusalOf(draft.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: draft.cuttingJobId })))).toBe('demand-changed');
  });
});

describe('the solver worker’s side of the queue (ADR 0010)', () => {
  it('discards a result for a job the planner released while it solved, and fails the solve', async () => {
    const { solver, draftJob, events } = await database();
    const draft = await draftJob();
    const { solveJobId } = await draft.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: draft.cuttingJobId }));
    const claimed = (await claimSolveJob(solver, lease))!;
    await draft.run((tx) => releaseCuttingJob(tx, { cuttingJobId: draft.cuttingJobId, candidateId: draft.precomputed }));

    const outcome = await completeSolveJob(solver, { ...claimed, certificateCsv: demoCertificate, solverCommit, stopReason: 'finished' });
    const failure = 'the cutting job was released while it solved; the result was discarded';
    expect(outcome).toEqual({ outcome: 'cutting-job-released', failure });
    const job = await draft.run((tx) => getCuttingJob(tx, draft.cuttingJobId));
    expect(job.candidates.map((candidate) => candidate.source)).toEqual(['precomputed']);
    expect(job.solves).toEqual([expect.objectContaining({ state: 'failed', failure })]);
    expect(await events(draft.workspace, 'SolveFailed')).toEqual([{ cuttingJobId: draft.cuttingJobId, solveJobId, failure }]);
  });

  it('claims the oldest job in any workspace, and saves a valid result as a solver candidate', async () => {
    const { solver, draftJob, events } = await database();
    const first = await draftJob();
    const second = await draftJob();
    const { solveJobId } = await first.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: first.cuttingJobId }));
    await second.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: second.cuttingJobId }));

    const claimed = (await claimSolveJob(solver, lease))!;
    expect(claimed).toMatchObject({ workspaceId: first.workspace, solveJobId, cuttingJobId: first.cuttingJobId, attempt: 1 });
    expect(claimed.instance.items.map((item) => item.id)).toEqual([first.panels, first.blanks]);
    expect(await renewSolveLease(solver, { ...claimed, ...lease })).toBe(true);

    const metrics = { runSeconds: 31.25, firstLayoutSeconds: 0.053, memoryLimitMb: 1024, peakMemoryMb: 87 };
    const outcome = await completeSolveJob(solver, { ...claimed, certificateCsv: demoCertificate, solverCommit, stopReason: 'quiet-period', metrics });
    expect(outcome).toEqual({ outcome: 'saved', candidateId: expect.any(String), sheets: 2 });
    const job = await first.run((tx) => getCuttingJob(tx, first.cuttingJobId));
    expect(job.candidates.map((candidate) => candidate.source)).toEqual(['precomputed', 'solver']);
    expect(job.solves).toEqual([
      expect.objectContaining({ id: solveJobId, state: 'done', attempts: 1, stopReason: 'quiet-period', solverCommit, finishedAt: expect.any(String), ...metrics }),
    ]);
    expect(job.solves[0]!.candidateId).toBe((outcome as { candidateId: string }).candidateId);
    expect(await events(first.workspace, 'LayoutCandidateReady')).toEqual([
      expect.objectContaining({ source: 'precomputed' }),
      { cuttingJobId: first.cuttingJobId, candidateId: job.solves[0]!.candidateId, source: 'solver', sheets: 2 },
    ]);

    // The result is saved once: a resend finds the attempt no longer holds the job.
    expect(await completeSolveJob(solver, { ...claimed, certificateCsv: demoCertificate, solverCommit, stopReason: 'quiet-period' })).toEqual({
      outcome: 'superseded',
    });
    expect((await claimSolveJob(solver, lease))!.workspaceId).toBe(second.workspace);
    expect(await claimSolveJob(solver, lease)).toBeUndefined();
  });

  it('gives two workers claiming at once two different jobs', async () => {
    const { solver, draftJob } = await database();
    for (let i = 0; i < 2; i++) {
      const draft = await draftJob();
      await draft.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: draft.cuttingJobId }));
    }
    const claims = await Promise.all([claimSolveJob(solver, lease), claimSolveJob(solver, lease)]);
    expect(new Set(claims.map((claim) => claim!.solveJobId)).size).toBe(2);
  });

  it('lets an expired attempt neither renew nor publish once another attempt has claimed the job', async () => {
    const { solver, draftJob } = await database();
    const draft = await draftJob();
    await draft.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: draft.cuttingJobId }));

    const expired = (await claimSolveJob(solver, { leaseSeconds: 0.2 }))!;
    expect(await claimSolveJob(solver, lease)).toBeUndefined(); // held while the lease runs
    await sleep(400);
    const current = (await claimSolveJob(solver, lease))!;
    expect(current).toMatchObject({ solveJobId: expired.solveJobId, attempt: 2 });
    expect(current.attemptToken).not.toBe(expired.attemptToken);

    expect(await renewSolveLease(solver, { ...expired, ...lease })).toBe(false);
    const late = { certificateCsv: demoCertificate, solverCommit, stopReason: 'finished' as const };
    expect(await completeSolveJob(solver, { ...expired, ...late })).toEqual({ outcome: 'superseded' });
    expect(await abandonSolveAttempt(solver, { ...expired, reason: 'a crash' })).toBe('superseded');
    expect((await draft.run((tx) => getCuttingJob(tx, draft.cuttingJobId))).candidates).toHaveLength(1);

    expect(await completeSolveJob(solver, { ...current, ...late })).toMatchObject({ outcome: 'saved' });
    expect((await draft.run((tx) => getCuttingJob(tx, draft.cuttingJobId))).candidates).toHaveLength(2);
  });

  it(`requeues an attempt that ended with nothing, and fails the job after ${MAX_SOLVE_ATTEMPTS} attempts`, async () => {
    const { solver, draftJob, events } = await database();
    const draft = await draftJob();
    const { solveJobId } = await draft.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: draft.cuttingJobId }));

    const measured = (attempt: number) => ({ runSeconds: attempt, memoryLimitMb: 512, peakMemoryMb: 100 * attempt });
    for (let attempt = 1; attempt < MAX_SOLVE_ATTEMPTS; attempt++) {
      const claimed = (await claimSolveJob(solver, lease))!;
      expect(claimed.attempt).toBe(attempt);
      expect(await abandonSolveAttempt(solver, { ...claimed, reason: 'exit code 139', metrics: measured(attempt) })).toBe('requeued');
      // A retried attempt's measurements go to the worker's log; the job keeps none until it ends.
      expect((await draft.run((tx) => getCuttingJob(tx, draft.cuttingJobId))).solves[0]!.runSeconds).toBeUndefined();
    }
    const last = (await claimSolveJob(solver, lease))!;
    expect(await abandonSolveAttempt(solver, { ...last, reason: 'exit code 139', metrics: measured(MAX_SOLVE_ATTEMPTS) })).toBe('failed');
    const failure = `no result after ${MAX_SOLVE_ATTEMPTS} attempts: the last ended with exit code 139`;
    const [failed] = (await draft.run((tx) => getCuttingJob(tx, draft.cuttingJobId))).solves;
    expect(failed).toEqual(expect.objectContaining({ state: 'failed', attempts: MAX_SOLVE_ATTEMPTS, failure, ...measured(MAX_SOLVE_ATTEMPTS) }));
    expect(failed!.firstLayoutSeconds).toBeUndefined();
    expect(await events(draft.workspace, 'SolveFailed')).toEqual([{ cuttingJobId: draft.cuttingJobId, solveJobId, failure }]);
    expect(await claimSolveJob(solver, lease)).toBeUndefined();
    // A failed solve no longer blocks a new one.
    await draft.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: draft.cuttingJobId }));
  });

  it('fails a job whose last attempt’s lease expired, when a worker next claims', async () => {
    const { solver, draftJob, events } = await database();
    const draft = await draftJob();
    await draft.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: draft.cuttingJobId }));
    for (let attempt = 1; attempt < MAX_SOLVE_ATTEMPTS; attempt++) {
      await abandonSolveAttempt(solver, { ...(await claimSolveJob(solver, lease))!, reason: 'a crash' });
    }
    await claimSolveJob(solver, { leaseSeconds: 0.2 });
    await sleep(400);
    expect(await claimSolveJob(solver, lease)).toBeUndefined();
    expect(await events(draft.workspace, 'SolveFailed')).toEqual([
      expect.objectContaining({ failure: `no result after ${MAX_SOLVE_ATTEMPTS} attempts: the last attempt's worker stopped renewing its lease` }),
    ]);
  });

  it('takes back an attempt given up for a shutdown without counting it', async () => {
    const { solver, draftJob } = await database();
    const draft = await draftJob();
    await draft.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: draft.cuttingJobId }));
    for (let restart = 0; restart < MAX_SOLVE_ATTEMPTS + 1; restart++) {
      const claimed = (await claimSolveJob(solver, lease))!;
      expect(claimed.attempt).toBe(1);
      expect(await releaseSolveAttempt(solver, claimed)).toBe('released');
      expect(await releaseSolveAttempt(solver, claimed)).toBe('superseded');
    }
    expect((await draft.run((tx) => getCuttingJob(tx, draft.cuttingJobId))).solves).toEqual([expect.objectContaining({ state: 'queued', attempts: 0 })]);
  });

  it('fails the job at once when the solver ran as asked and found no layout', async () => {
    const { solver, draftJob, events } = await database();
    const draft = await draftJob();
    const { solveJobId } = await draft.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: draft.cuttingJobId }));
    const claimed = (await claimSolveJob(solver, lease))!;
    const failure = 'the solver found no layout (time-limit)';
    const metrics = { runSeconds: 120.004, memoryLimitMb: 2048 };
    expect(await failSolveJob(solver, { ...claimed, failure, metrics })).toBe('failed');
    expect((await draft.run((tx) => getCuttingJob(tx, draft.cuttingJobId))).solves).toEqual([expect.objectContaining({ state: 'failed', ...metrics })]);
    expect((await draft.run((tx) => getCuttingJob(tx, draft.cuttingJobId))).solves[0]!.peakMemoryMb).toBeUndefined();
    expect(await failSolveJob(solver, { ...claimed, failure })).toBe('superseded');
    expect(await events(draft.workspace, 'SolveFailed')).toEqual([{ cuttingJobId: draft.cuttingJobId, solveJobId, failure }]);
  });

  it('fails the job when the result is not a valid layout, and saves no candidate', async () => {
    const { solver, draftJob } = await database();
    const draft = await draftJob();
    await draft.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: draft.cuttingJobId }));
    const claimed = (await claimSolveJob(solver, lease))!;
    // Only the first sheet: the 2 panels and 6 blanks on the second are missing.
    const oneSheet = demoCertificate
      .split('\n')
      .filter((row, index) => index === 0 || row.startsWith('0,'))
      .join('\n');
    const outcome = await completeSolveJob(solver, { ...claimed, certificateCsv: oneSheet, solverCommit, stopReason: 'time-limit' });
    expect(outcome).toMatchObject({ outcome: 'no-valid-layout', failure: expect.stringMatching(/^no valid layout: /) });
    const job = await draft.run((tx) => getCuttingJob(tx, draft.cuttingJobId));
    expect(job.candidates).toHaveLength(1);
    expect(job.solves[0]).toMatchObject({ state: 'failed' });

    const other = await draftJob();
    await other.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: other.cuttingJobId }));
    const next = (await claimSolveJob(solver, lease))!;
    const unreadable = await completeSolveJob(solver, { ...next, certificateCsv: 'not a certificate', solverCommit, stopReason: 'finished' });
    expect(unreadable).toMatchObject({ outcome: 'no-valid-layout', failure: expect.stringContaining("the certificate can't be read") });
  });

  it('checks a result against the profile’s kerf and edge trim', async () => {
    const { db, solver, draftJob } = await database();
    const certificateOf = (name: string) => readFileSync(new URL(`../../../solver-adapter/test/fixtures/${name}`, import.meta.url), 'utf8');
    const solveWith = async (kerfMm: number, edgeTrimMm: number, certificateCsv: string) => {
      const draft = await draftJob();
      await psql(db, `UPDATE planning.cutting_profile_revision SET kerf_mm = ${kerfMm}, edge_trim_mm = ${edgeTrimMm} WHERE workspace_id = '${draft.workspace}'`);
      await draft.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: draft.cuttingJobId }));
      const claimed = (await claimSolveJob(solver, lease))!;
      return completeSolveJob(solver, { ...claimed, certificateCsv, solverCommit, stopReason: 'finished' });
    };
    expect(await solveWith(3, 10, certificateOf('two-order-kerf-3-trim-10.csv'))).toMatchObject({ outcome: 'saved', sheets: 4 });
    // The zero-kerf demo layout can't be cut with a 3 mm blade, nor trimmed: no slice leaves room for either.
    expect(await solveWith(3, 0, demoCertificate)).toMatchObject({ outcome: 'no-valid-layout', failure: expect.stringContaining('but the kerf is 3 mm') });
    expect(await solveWith(0, 10, demoCertificate)).toMatchObject({
      outcome: 'no-valid-layout',
      failure: expect.stringContaining("the solver didn't trim the sheet's edges, but the cutting profile trims 10 mm"),
    });
  });

  it('keeps the worker’s role to the queue: it sees every workspace’s solve jobs and no other planning table', async () => {
    const { app, solver, draftJob } = await database();
    const draft = await draftJob();
    await draft.run((tx) => requestSolve(tx, { largestSolveMb: 2048, cuttingJobId: draft.cuttingJobId }));
    expect(await solver.query(sql`select count(*)::int as n from planning.solve_job`)).toEqual([{ n: 1 }]);
    await expect(solver.query(sql`select lot_id from planning.cutting_job`)).rejects.toThrow(/permission denied/);
    await expect(solver.query(sql`select id from planning.work_order_revision`)).rejects.toThrow(/permission denied/);
    await expect(solver.query(sql`update planning.solve_job set instance = '{}'`)).rejects.toThrow(/permission denied/);
    await expect(solver.query(sql`delete from planning.solve_job`)).rejects.toThrow(/permission denied/);
    // The api's role sees no workspace's queue but its own, and can't touch the queue columns.
    expect(await app.query(sql`select count(*)::int as n from planning.solve_job`)).toEqual([{ n: 0 }]);
    await draft.run(async (tx) => {
      await expect(tx.query(sql`update planning.solve_job set state = 'done'`)).rejects.toThrow(/permission denied/);
    });
  });
});

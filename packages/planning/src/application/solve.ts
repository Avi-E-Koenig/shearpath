import { randomUUID } from 'node:crypto';
import { event } from '@shearpath/contracts';
import { getLot } from '@shearpath/inventory';
import { itemsForPlanning } from '@shearpath/ordering';
import { type Database, refuse, inUnitOfWork, recordEvent, scopeToWorkspace, WorkspaceId, type WorkspaceTx } from '@shearpath/platform';
import { type Certificate, CertificateFormatError, expectedSheets, inSolverUnits, parseCertificate, validateLayout } from '@shearpath/solver-adapter';
import { failureText, MAX_SOLVE_ATTEMPTS, type SolveInstance, type SolveMetrics, type SolveRequest, type SolveSettings, settingsConflict, sizeClass, solveSettings, type StopReason } from '../domain/solve.ts';
import { insertCandidate, selectCuttingJob, selectCuttingProfile, selectWorkOrders } from '../infrastructure/planning-sql.ts';
import {
  extendLease,
  insertSolveJob,
  isDraft,
  lockHeld,
  lockOldestClaimable,
  markClaimed,
  markDone,
  markFailed,
  markRequeued,
  selectOpenSolveJob,
} from '../infrastructure/solve-sql.ts';

// The live solve (ADR 0009, ADR 0010). The planner's request runs in the caller's unit of work, as
// any command does. The rest is the solver worker's side of the queue: it runs as shearpath_solver,
// opens its own transactions, and settles a job only while its attempt token is the current one.


/**
 * Queues a live solve of a draft cutting job (demo step 3's "re-solve"). The job snapshots the
 * instance as it stands now (the lot's free sheets, each work order's item, the profile's cuts),
 * so the solve never reads live demand or stock. A job has at most one open solve. Demand that
 * changed since the job was planned (a new item revision, an order no longer accepted) is refused,
 * not solved: the work orders would no longer match it.
 */
export async function requestSolve(
  tx: WorkspaceTx,
  command: {
    readonly cuttingJobId: string;
    readonly settings?: SolveRequest;
    /** The most memory one solve may have on the solver workers (largestSolveMb). */
    readonly largestSolveMb: number;
  },
): Promise<{ solveJobId: string; settings: SolveSettings }> {
  const job = (await selectCuttingJob(tx, command.cuttingJobId)) ?? refuse(404, 'cutting-job-not-found', 'no such cutting job');
  if (job.status !== 'draft') refuse(409, 'cutting-job-already-released', 'a released cutting job keeps its layout; it is not solved again');
  if (await selectOpenSolveJob(tx, job.id)) refuse(409, 'solve-in-progress', 'the cutting job already has a solve queued or running');
  const settings = solveSettings(command.settings ?? {});
  if (settings.memoryMb !== undefined && settings.memoryMb > command.largestSolveMb) {
    refuse(422, 'solve-memory-too-large', `a solve may have at most ${command.largestSolveMb} MB on the solver workers; ${settings.memoryMb} MB was asked for`);
  }

  const profile = (await selectCuttingProfile(tx, job.cuttingProfileRevisionId))!;
  // A profile may hold hundredths of a millimetre; the solver cuts in tenths, so it couldn't be asked.
  const finer = (['kerfMm', 'edgeTrimMm'] as const).filter((cut) => !inSolverUnits(profile[cut]));
  if (finer.length > 0) {
    const named = finer.map((cut) => `${cut === 'kerfMm' ? 'kerf' : 'edge trim'} ${profile[cut]} mm`).join(' and ');
    refuse(422, 'profile-not-supported', `the solver works in tenths of a millimetre, and the profile's ${named} is finer`);
  }
  const lot = (await getLot(tx, job.lotId)) ?? refuse(404, 'lot-not-found', 'the cutting job’s lot no longer exists');
  const workOrders = await selectWorkOrders(tx, job.id);
  if (lot.free === 0) refuse(409, 'lot-has-no-free-sheets', 'every sheet of the cutting job’s lot is reserved; a solve would have none to use');
  const items = await itemsForPlanning(
    tx,
    workOrders.map((workOrder) => workOrder.orderItemId),
  );
  const instance: SolveInstance = {
    sheet: { widthMm: lot.widthMm, lengthMm: lot.lengthMm, count: lot.free },
    items: workOrders.map((workOrder) => {
      const item = items.find((found) => found.orderItemId === workOrder.orderItemId);
      if (!item || item.revision !== workOrder.orderItemRevision || item.orderStatus !== 'accepted') {
        refuse(409, 'demand-changed', `order item ${workOrder.orderItemId} changed since the cutting job was planned; plan it again`);
      }
      return { id: item!.orderItemId, widthMm: item!.widthMm, lengthMm: item!.lengthMm, quantity: workOrder.quantity, rotationAllowed: item!.rotationAllowed };
    }),
    stages: profile.stages,
    kerfMm: profile.kerfMm,
    edgeTrimMm: profile.edgeTrimMm,
    firstCut: profile.firstCut,
  };
  refuseWhatTheTrimLeavesNoRoomFor(instance);
  const conflict = settingsConflict(settings, sizeClass(expectedSheets(instance)).capSeconds);
  if (conflict) refuse(422, 'solve-settings-conflict', conflict);
  const solveJobId = await insertSolveJob(tx, { cuttingJobId: job.id, instance, settings, maxAttempts: MAX_SOLVE_ATTEMPTS });
  await recordEvent(tx, event('SolveRequested', 1, { cuttingJobId: job.id, solveJobId }));
  return { solveJobId, settings };
}

/**
 * A trim that eats the whole sheet, or leaves too little of it for an item whichever way it may
 * turn, could never be solved: the profile doesn't suit this lot.
 */
function refuseWhatTheTrimLeavesNoRoomFor({ sheet, items, edgeTrimMm }: SolveInstance) {
  if (edgeTrimMm === 0) return;
  const widthMm = sheet.widthMm - 2 * edgeTrimMm;
  const lengthMm = sheet.lengthMm - 2 * edgeTrimMm;
  if (widthMm <= 0 || lengthMm <= 0) {
    refuse(422, 'profile-not-supported', `the profile's ${edgeTrimMm} mm edge trim leaves nothing of the ${sheet.widthMm} × ${sheet.lengthMm} mm sheet`);
  }
  for (const item of items) {
    const fits = (item.widthMm <= widthMm && item.lengthMm <= lengthMm) || (item.rotationAllowed && item.lengthMm <= widthMm && item.widthMm <= lengthMm);
    if (!fits) {
      refuse(
        422,
        'profile-not-supported',
        `order item ${item.id} (${item.widthMm} × ${item.lengthMm} mm) doesn't fit the ${widthMm} × ${lengthMm} mm left inside the profile's ${edgeTrimMm} mm edge trim`,
      );
    }
  }
}

/** One attempt at a solve job: what the worker needs to run it, and the token that proves it holds it. */
export interface ClaimedSolve {
  readonly workspaceId: WorkspaceId;
  readonly solveJobId: string;
  readonly cuttingJobId: string;
  readonly attemptToken: string;
  readonly attempt: number;
  readonly instance: SolveInstance;
  readonly settings: SolveSettings;
}

/** Identifies one attempt: the job, its workspace and the token its claim issued. */
export interface SolveAttempt {
  readonly workspaceId: WorkspaceId;
  readonly solveJobId: string;
  readonly attemptToken: string;
}

const exhausted = (attempts: number) => `no result after ${attempts} attempt${attempts === 1 ? '' : 's'}`;

function readCertificate(csv: string): { ok: true; certificate: Certificate } | { ok: false; problems: readonly string[] } {
  try {
    return { ok: true, certificate: parseCertificate(csv) };
  } catch (error) {
    if (!(error instanceof CertificateFormatError)) throw error;
    return { ok: false, problems: [`the certificate can't be read: ${error.message}`] };
  }
}

/**
 * Claims the oldest open job in any workspace, or undefined when there is none: a queued job, or a
 * running one whose lease expired because its worker died. The claim issues a new attempt token, so
 * the earlier attempt can no longer renew or save. A job whose expired attempt was its last is
 * marked failed instead, and the search goes on.
 */
export async function claimSolveJob(db: Database, options: { readonly leaseSeconds: number }): Promise<ClaimedSolve | undefined> {
  return db.transaction('read committed', async (tx) => {
    for (;;) {
      const open = await lockOldestClaimable(tx);
      if (!open) return undefined;
      const workspaceId = WorkspaceId.parse(open.workspaceId);
      if (open.attempts >= open.maxAttempts) {
        const failure = failureText(`${exhausted(open.attempts)}: the last attempt's worker stopped renewing its lease`);
        await markFailed(tx, { workspaceId, id: open.id, failure });
        await recordEvent(await scopeToWorkspace(tx, workspaceId), event('SolveFailed', 1, { cuttingJobId: open.cuttingJobId, solveJobId: open.id, failure }));
        continue;
      }
      const attemptToken = randomUUID();
      const claimed = await markClaimed(tx, { workspaceId, id: open.id, attemptToken, leaseSeconds: options.leaseSeconds });
      return {
        workspaceId,
        solveJobId: open.id,
        cuttingJobId: open.cuttingJobId,
        attemptToken,
        attempt: claimed.attempts,
        instance: claimed.instance,
        settings: claimed.settings,
      };
    }
  });
}

/** Extends the attempt's lease. False once another attempt holds the job: the worker should stop. */
export function renewSolveLease(db: Database, attempt: SolveAttempt & { readonly leaseSeconds: number }): Promise<boolean> {
  return db.transaction('read committed', (tx) =>
    extendLease(tx, { workspaceId: attempt.workspaceId, id: attempt.solveJobId, attemptToken: attempt.attemptToken, leaseSeconds: attempt.leaseSeconds }),
  );
}

export type SolveOutcome =
  | { readonly outcome: 'saved'; readonly candidateId: string; readonly sheets: number }
  | { readonly outcome: 'no-valid-layout'; readonly failure: string }
  | { readonly outcome: 'cutting-job-released'; readonly failure: string }
  | { readonly outcome: 'superseded' };

/**
 * Saves the attempt's result, if the attempt still holds the job. The certificate is checked by
 * independent validation against the job's snapshot (ADR 0005): a valid one becomes a solver
 * candidate and the job is done; an invalid or unreadable one fails the job, the only way a solve
 * with a result fails. A result for a job the planner released meanwhile is discarded, and the
 * solve fails: a released job keeps its layout. Candidate, job and event commit together, or not at all.
 */
export async function completeSolveJob(
  db: Database,
  attempt: SolveAttempt & { readonly certificateCsv: string; readonly solverCommit: string; readonly stopReason: StopReason; readonly metrics?: SolveMetrics },
): Promise<SolveOutcome> {
  return inUnitOfWork(db, attempt.workspaceId, async (tx) => {
    const held = await lockHeld(tx, { workspaceId: attempt.workspaceId, id: attempt.solveJobId, attemptToken: attempt.attemptToken });
    if (!held) return { outcome: 'superseded' } as const;
    const fail = async (failure: string) => {
      await markFailed(tx, { workspaceId: attempt.workspaceId, id: attempt.solveJobId, failure, metrics: attempt.metrics });
      await recordEvent(tx, event('SolveFailed', 1, { cuttingJobId: held.cuttingJobId, solveJobId: attempt.solveJobId, failure }));
    };
    if (!(await isDraft(tx, held.cuttingJobId))) {
      const failure = 'the cutting job was released while it solved; the result was discarded';
      await fail(failure);
      return { outcome: 'cutting-job-released', failure } as const;
    }

    const read = readCertificate(attempt.certificateCsv);
    const validation = read.ok ? validateLayout(held.instance, read.certificate) : read;
    if (!validation.ok) {
      const failure = failureText(`no valid layout: ${validation.problems.join('; ')}`);
      await fail(failure);
      return { outcome: 'no-valid-layout', failure } as const;
    }

    const { layout } = validation;
    const certificate = (read as Extract<typeof read, { ok: true }>).certificate;
    const candidateId = await insertCandidate(tx, {
      cuttingJobId: held.cuttingJobId,
      source: 'solver',
      solverCommit: attempt.solverCommit,
      certificate,
      layout,
    });
    await markDone(tx, { workspaceId: attempt.workspaceId, id: attempt.solveJobId, candidateId, stopReason: attempt.stopReason, solverCommit: attempt.solverCommit, metrics: attempt.metrics });
    const sheets = layout.sheets.length;
    await recordEvent(tx, event('LayoutCandidateReady', 1, { cuttingJobId: held.cuttingJobId, candidateId, source: 'solver', sheets }));
    return { outcome: 'saved', candidateId, sheets } as const;
  });
}

/**
 * Gives an attempt back unfinished, because the worker is shutting down: the job returns to the
 * queue as it was, and the attempt doesn't count against it. A restart isn't a failure.
 */
export async function releaseSolveAttempt(db: Database, attempt: SolveAttempt): Promise<'released' | 'superseded'> {
  return inUnitOfWork(db, attempt.workspaceId, async (tx) => {
    const held = await lockHeld(tx, { workspaceId: attempt.workspaceId, id: attempt.solveJobId, attemptToken: attempt.attemptToken });
    if (!held) return 'superseded';
    await markRequeued(tx, { workspaceId: attempt.workspaceId, id: attempt.solveJobId, countAttempt: false });
    return 'released';
  });
}

/**
 * Ends the job without a layout, when the attempt ran as asked and found none: another attempt
 * would only repeat it.
 */
export async function failSolveJob(
  db: Database,
  attempt: SolveAttempt & { readonly failure: string; readonly metrics?: SolveMetrics },
): Promise<'failed' | 'superseded'> {
  return inUnitOfWork(db, attempt.workspaceId, async (tx) => {
    const held = await lockHeld(tx, { workspaceId: attempt.workspaceId, id: attempt.solveJobId, attemptToken: attempt.attemptToken });
    if (!held) return 'superseded';
    const failure = failureText(attempt.failure);
    await markFailed(tx, { workspaceId: attempt.workspaceId, id: attempt.solveJobId, failure, metrics: attempt.metrics });
    await recordEvent(tx, event('SolveFailed', 1, { cuttingJobId: held.cuttingJobId, solveJobId: attempt.solveJobId, failure }));
    return 'failed';
  });
}

/**
 * Gives up an attempt that ended with nothing to save (the solver crashed, or the worker is
 * shutting down): the job goes back to the queue, or fails if this was its last attempt.
 */
export async function abandonSolveAttempt(
  db: Database,
  attempt: SolveAttempt & { readonly reason: string; readonly metrics?: SolveMetrics },
): Promise<'requeued' | 'failed' | 'superseded'> {
  return inUnitOfWork(db, attempt.workspaceId, async (tx) => {
    const held = await lockHeld(tx, { workspaceId: attempt.workspaceId, id: attempt.solveJobId, attemptToken: attempt.attemptToken });
    if (!held) return 'superseded';
    if (held.attempts < held.maxAttempts) {
      await markRequeued(tx, { workspaceId: attempt.workspaceId, id: attempt.solveJobId, countAttempt: true });
      return 'requeued';
    }
    const failure = failureText(`${exhausted(held.attempts)}: the last ended with ${attempt.reason}`);
    await markFailed(tx, { workspaceId: attempt.workspaceId, id: attempt.solveJobId, failure, metrics: attempt.metrics });
    await recordEvent(tx, event('SolveFailed', 1, { cuttingJobId: held.cuttingJobId, solveJobId: attempt.solveJobId, failure }));
    return 'failed';
  });
}

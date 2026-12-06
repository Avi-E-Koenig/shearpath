import * as contracts from '@shearpath/contracts';
import { json, sql, Timestamp, type Transaction, type WorkspaceTx } from '@shearpath/platform';
import { z } from 'zod';
import type { SolveInstance, SolveMetrics, SolveSettings, StopReason } from '../domain/solve.ts';

// The solve queue's SQL (ADR 0010). Requests and reads run in a workspace's unit of work as
// shearpath_app; claiming and settling run as shearpath_solver, whose policy shows it every
// workspace's queue even inside a workspace's transaction, so every statement on the queue that
// the worker runs names the workspace itself.

const absentIfNull = <T extends z.ZodType>(schema: T) => schema.nullable().transform((value) => value ?? undefined);

const SettingsRow = contracts.SolveSettings;
const InstanceRow = z.object({
  sheet: z.object({ widthMm: z.number(), lengthMm: z.number(), count: z.number().int() }),
  items: z.array(z.object({ id: z.string(), widthMm: z.number(), lengthMm: z.number(), quantity: z.number().int(), rotationAllowed: z.boolean() })),
  stages: z.number().int(),
  kerfMm: z.number(),
  edgeTrimMm: z.number(),
  firstCut: z.enum(['any', 'vertical', 'horizontal']),
});

export async function insertSolveJob(
  tx: WorkspaceTx,
  job: { cuttingJobId: string; instance: SolveInstance; settings: SolveSettings; maxAttempts: number },
): Promise<string> {
  const rows = await tx.query(sql`
    insert into planning.solve_job (cutting_job_id, instance, settings, max_attempts)
    values (${job.cuttingJobId}, ${json(job.instance)}::jsonb, ${json(job.settings)}::jsonb, ${job.maxAttempts})
    returning id
  `);
  return z.object({ id: z.uuid() }).parse(rows[0]).id;
}

export async function selectOpenSolveJob(tx: WorkspaceTx, cuttingJobId: string): Promise<string | undefined> {
  const rows = await tx.query(sql`
    select id from planning.solve_job where cutting_job_id = ${cuttingJobId} and state in ('queued', 'running')
  `);
  return rows[0] && z.object({ id: z.uuid() }).parse(rows[0]).id;
}

const SolveJobRow = z.object({
  id: z.uuid(),
  state: z.enum(['queued', 'running', 'done', 'failed']),
  attempts: z.number().int().nonnegative(),
  settings: SettingsRow,
  candidateId: absentIfNull(z.uuid()),
  stopReason: absentIfNull(z.enum(['finished', 'quiet-period', 'time-limit', 'memory-limit', 'crashed'])),
  solverCommit: absentIfNull(z.string()),
  failure: absentIfNull(z.string()),
  createdAt: Timestamp,
  finishedAt: absentIfNull(Timestamp),
  runSeconds: absentIfNull(z.coerce.number()),
  firstLayoutSeconds: absentIfNull(z.coerce.number()),
  memoryLimitMb: absentIfNull(z.number().int()),
  peakMemoryMb: absentIfNull(z.number().int()),
});
export type SolveJob = z.infer<typeof SolveJobRow>;

/** A cutting job's solves, oldest first: queued, running and finished. */
export async function selectSolveJobs(tx: WorkspaceTx, cuttingJobId: string): Promise<SolveJob[]> {
  const rows = await tx.query(sql`
    select id, state, attempts, settings, candidate_id as "candidateId", stop_reason as "stopReason",
           solver_commit as "solverCommit", failure, created_at as "createdAt", finished_at as "finishedAt",
           run_seconds as "runSeconds", first_layout_seconds as "firstLayoutSeconds",
           memory_limit_mb as "memoryLimitMb", peak_memory_mb as "peakMemoryMb"
    from planning.solve_job where cutting_job_id = ${cuttingJobId}
    order by created_at, id
  `);
  return z.array(SolveJobRow).parse(rows);
}

const OpenRow = z.object({
  workspaceId: z.uuid(),
  id: z.uuid(),
  cuttingJobId: z.uuid(),
  attempts: z.number().int(),
  maxAttempts: z.number().int(),
});

/**
 * The oldest job a worker may claim, locked, across workspaces: one queued, or one running whose
 * lease has expired. Jobs another worker holds locked are skipped, not waited for, and so are jobs
 * of a workspace a demo reset retired, which nothing reads any more (ADR 0015).
 */
export async function lockOldestClaimable(tx: Transaction): Promise<z.infer<typeof OpenRow> | undefined> {
  const rows = await tx.query(sql`
    select workspace_id as "workspaceId", id, cutting_job_id as "cuttingJobId", attempts, max_attempts as "maxAttempts"
    from planning.solve_job
    where (state = 'queued' or (state = 'running' and lease_expires_at < now()))
      and not exists (select 1 from platform.workspace w where w.id = solve_job.workspace_id and w.retired_at is not null)
    order by created_at, id
    limit 1
    for update skip locked
  `);
  return rows[0] && OpenRow.parse(rows[0]);
}

const ClaimRow = z.object({ attempts: z.number().int(), instance: InstanceRow, settings: SettingsRow });

/** Marks a locked job running under a new attempt token and lease. */
export async function markClaimed(
  tx: Transaction,
  job: { workspaceId: string; id: string; attemptToken: string; leaseSeconds: number },
): Promise<z.infer<typeof ClaimRow>> {
  const rows = await tx.query(sql`
    update planning.solve_job
    set state = 'running', attempts = attempts + 1, attempt_token = ${job.attemptToken},
        lease_expires_at = now() + make_interval(secs => ${job.leaseSeconds})
    where workspace_id = ${job.workspaceId} and id = ${job.id}
    returning attempts, instance, settings
  `);
  return ClaimRow.parse(rows[0]);
}

/** Extends the lease, if this attempt still holds the job. */
export async function extendLease(
  tx: Transaction,
  job: { workspaceId: string; id: string; attemptToken: string; leaseSeconds: number },
): Promise<boolean> {
  const rows = await tx.query(sql`
    update planning.solve_job set lease_expires_at = now() + make_interval(secs => ${job.leaseSeconds})
    where workspace_id = ${job.workspaceId} and id = ${job.id} and state = 'running' and attempt_token = ${job.attemptToken}
    returning id
  `);
  return rows.length === 1;
}

const HeldRow = z.object({ cuttingJobId: z.uuid(), attempts: z.number().int(), maxAttempts: z.number().int(), instance: InstanceRow });

/** The job, locked, if this attempt still holds it: the only way to settle it. */
export async function lockHeld(
  tx: WorkspaceTx,
  job: { workspaceId: string; id: string; attemptToken: string },
): Promise<z.infer<typeof HeldRow> | undefined> {
  const rows = await tx.query(sql`
    select cutting_job_id as "cuttingJobId", attempts, max_attempts as "maxAttempts", instance
    from planning.solve_job
    where workspace_id = ${job.workspaceId} and id = ${job.id} and state = 'running' and attempt_token = ${job.attemptToken}
    for update
  `);
  return rows[0] && HeldRow.parse(rows[0]);
}

/** Whether the solve's cutting job is still a draft: a released one keeps its layout. */
export async function isDraft(tx: WorkspaceTx, cuttingJobId: string): Promise<boolean> {
  const rows = await tx.query(sql`select status from planning.cutting_job where id = ${cuttingJobId}`);
  return z.object({ status: z.string() }).parse(rows[0]).status === 'draft';
}

export async function markDone(
  tx: WorkspaceTx,
  job: { workspaceId: string; id: string; candidateId: string; stopReason: StopReason; solverCommit: string; metrics?: SolveMetrics },
): Promise<void> {
  const m = measured(job.metrics);
  await tx.query(sql`
    update planning.solve_job
    set state = 'done', candidate_id = ${job.candidateId}, stop_reason = ${job.stopReason}, solver_commit = ${job.solverCommit},
        lease_expires_at = null, finished_at = now(),
        run_seconds = ${m.runSeconds}, first_layout_seconds = ${m.firstLayoutSeconds},
        memory_limit_mb = ${m.memoryLimitMb}, peak_memory_mb = ${m.peakMemoryMb}
    where workspace_id = ${job.workspaceId} and id = ${job.id}
  `);
}

/**
 * Ends the job without a layout. Works on any open job, so the claim can fail an exhausted one;
 * an attempt that ran stores what it measured, one that never ran leaves the columns empty.
 */
export async function markFailed(tx: Transaction, job: { workspaceId: string; id: string; failure: string; metrics?: SolveMetrics }): Promise<void> {
  const m = measured(job.metrics);
  await tx.query(sql`
    update planning.solve_job
    set state = 'failed', failure = ${job.failure}, lease_expires_at = null, finished_at = now(),
        run_seconds = ${m.runSeconds}, first_layout_seconds = ${m.firstLayoutSeconds},
        memory_limit_mb = ${m.memoryLimitMb}, peak_memory_mb = ${m.peakMemoryMb}
    where workspace_id = ${job.workspaceId} and id = ${job.id}
  `);
}

/**
 * Puts a job back in the queue after an attempt that ended without a result. An attempt the
 * worker gave back unfinished (it was shutting down) doesn't count against the job's attempts.
 */
export async function markRequeued(tx: WorkspaceTx, job: { workspaceId: string; id: string; countAttempt: boolean }): Promise<void> {
  await tx.query(sql`
    update planning.solve_job
    set state = 'queued', attempt_token = null, lease_expires_at = null,
        attempts = attempts - ${job.countAttempt ? 0 : 1}
    where workspace_id = ${job.workspaceId} and id = ${job.id}
  `);
}

/** The ending attempt's measurements as column values, null for whatever it didn't measure. */
function measured(metrics: SolveMetrics | undefined) {
  return {
    runSeconds: metrics?.runSeconds ?? null,
    firstLayoutSeconds: metrics?.firstLayoutSeconds ?? null,
    memoryLimitMb: metrics?.memoryLimitMb ?? null,
    peakMemoryMb: metrics?.peakMemoryMb ?? null,
  };
}

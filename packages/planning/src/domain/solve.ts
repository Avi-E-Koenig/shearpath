import type { SolverInstance } from '@shearpath/solver-adapter';

// A live solve (ADR 0009, ADR 0010): what the planner asks for, what the job snapshots for the
// solver, and how a solve ends.

/** How long a solve may run and how it decides to stop (Quiet-Period Stop). */
export interface SolveSettings {
  /** Whether the planner waits for it (interactive) or it runs unattended (background). */
  readonly mode: 'interactive' | 'background';
  /**
   * `auto`: the quiet window, minimum run and cap by job size (Quiet-Period Stop); `quiet`: the same
   * window with no minimum run; `fixed`: no quiet stop, run to the cap.
   */
  readonly stopMethod: 'auto' | 'quiet' | 'fixed';
  /** The hard cap on one attempt's run time, if the planner set one; otherwise the job's size sets it. */
  readonly timeLimitSeconds?: number;
  /**
   * For `auto`: no quiet stop before this many seconds, in place of the job's size class's minimum
   * run. It still shrinks to fit under the cap.
   */
  readonly minimumSeconds?: number;
  /** The solver's own memory limit for this solve, if the planner set one; otherwise the worker's default. */
  readonly memoryMb?: number;
}

export type SolveRequest = Partial<SolveSettings>;

/** The request with its defaults filled in, as the job stores it. */
export function solveSettings(request: SolveRequest): SolveSettings {
  return {
    mode: request.mode ?? 'interactive',
    stopMethod: request.stopMethod ?? 'auto',
    ...(request.timeLimitSeconds !== undefined && { timeLimitSeconds: request.timeLimitSeconds }),
    ...(request.minimumSeconds !== undefined && { minimumSeconds: request.minimumSeconds }),
    ...(request.memoryMb !== undefined && { memoryMb: request.memoryMb }),
  };
}

/**
 * Why these settings contradict themselves, if they do: only `auto` has a minimum run, and a
 * minimum the planner set can't be longer than the cap they set.
 */
export function settingsConflict(settings: SolveSettings): string | undefined {
  if (settings.minimumSeconds === undefined) return undefined;
  if (settings.stopMethod !== 'auto') return `the stop method ${settings.stopMethod} has no minimum run; minimumSeconds needs auto`;
  if (settings.timeLimitSeconds !== undefined && settings.minimumSeconds > settings.timeLimitSeconds) {
    return `the minimum run (${settings.minimumSeconds} s) is longer than the time limit (${settings.timeLimitSeconds} s)`;
  }
  return undefined;
}

/** What a solver worker's container keeps for Node itself, beside its solves. */
export const WORKER_NODE_HEADROOM_MB = 512;

/**
 * The most memory one solve may ask for: what the worker container's limit (`SOLVER_WORKER_MEMORY`,
 * Compose's `mem_limit`, such as `2560m`) leaves after Node's headroom, shared by its
 * `SOLVER_CONCURRENCY` solves. A solve asking for more could get the container OOM-killed, and every
 * solve it runs with it, so it is refused instead.
 */
export function largestSolveMb(workerMemory: string, concurrency: number): number {
  const match = /^(\d+(?:\.\d+)?)([bkmg])?$/i.exec(workerMemory.trim());
  if (!match) throw new Error(`SOLVER_WORKER_MEMORY must look like 2560m or 2g, not ${JSON.stringify(workerMemory)}`);
  const perMb = { b: 1 / 1024 ** 2, k: 1 / 1024, m: 1, g: 1024 }[(match[2] ?? 'b').toLowerCase() as 'b' | 'k' | 'm' | 'g'];
  return Math.max(0, Math.floor((Number(match[1]) * perMb - WORKER_NODE_HEADROOM_MB) / concurrency));
}

/** The job as the solver sees it, snapshotted when the solve is requested, with the profile's cuts. */
export type SolveInstance = SolverInstance;

/**
 * Why a solve stopped with a layout: the solver finished, went quiet, hit a limit, or crashed
 * after writing a layout that still passed validation.
 */
export type StopReason = 'finished' | 'quiet-period' | 'time-limit' | 'memory-limit' | 'crashed';

/** A solve's failure as stored and announced: the same text in both, within the column's limit. */
export const failureText = (failure: string) => (failure.length <= 2000 ? failure : `${failure.slice(0, 1999)}…`);

/** Claims of one solve job, a crashed worker's included, before it is marked failed. */
export const MAX_SOLVE_ATTEMPTS = 3;

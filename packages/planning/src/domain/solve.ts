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
   * run. It may not be longer than the cap: the planner's time limit, or else the size class's.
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
 * The Quiet-Period Stop table, by the job's expected sheets: small (≤ 5), medium (6–50) and large
 * jobs. W is the shortest quiet window; large jobs run a minimum time, because their late gains come
 * after long quiet stretches; the cap applies unless the planner set a time limit.
 */
export function sizeClass(expectedSheets: number): { readonly windowSeconds: number; readonly minimumSeconds: number; readonly capSeconds: number } {
  if (expectedSheets <= 5) return { windowSeconds: 30, minimumSeconds: 0, capSeconds: 120 };
  if (expectedSheets <= 50) return { windowSeconds: 60, minimumSeconds: 0, capSeconds: 300 };
  return { windowSeconds: 60, minimumSeconds: 300, capSeconds: 900 };
}

/**
 * Why these settings contradict themselves, if they do: only `auto` has a minimum run, and a
 * minimum the planner set can't be longer than the cap: theirs, or else the job's size class's.
 */
export function settingsConflict(settings: SolveSettings, sizeCapSeconds: number): string | undefined {
  if (settings.minimumSeconds === undefined) return undefined;
  if (settings.stopMethod !== 'auto') return `the stop method ${settings.stopMethod} has no minimum run; minimumSeconds needs auto`;
  if (settings.timeLimitSeconds !== undefined) {
    if (settings.minimumSeconds > settings.timeLimitSeconds) {
      return `the minimum run (${settings.minimumSeconds} s) is longer than the time limit (${settings.timeLimitSeconds} s)`;
    }
  } else if (settings.minimumSeconds > sizeCapSeconds) {
    return `the minimum run (${settings.minimumSeconds} s) is longer than this job's cap (${sizeCapSeconds} s, from its size); set timeLimitSeconds to run longer`;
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
  const mb = workerMemoryMb(workerMemory);
  if (mb === undefined) throw new Error(`SOLVER_WORKER_MEMORY must look like 2560m, 2g or 2gb, not ${JSON.stringify(workerMemory)}`);
  return Math.max(0, Math.floor((mb - WORKER_NODE_HEADROOM_MB) / concurrency));
}

/**
 * A Compose memory size (`2560m`, `2g`, `2gb`, `1024MB`, or bytes) in MB, or undefined if Compose
 * wouldn't read it.
 */
export function workerMemoryMb(workerMemory: string): number | undefined {
  const match = /^(\d+(?:\.\d+)?)(?:([kmg])b?|b)?$/i.exec(workerMemory.trim());
  if (!match) return undefined;
  const perMb = { b: 1 / 1024 ** 2, k: 1 / 1024, m: 1, g: 1024 }[(match[2] ?? 'b').toLowerCase() as 'b' | 'k' | 'm' | 'g'];
  return Number(match[1]) * perMb;
}

/** The job as the solver sees it, snapshotted when the solve is requested, with the profile's cuts. */
export type SolveInstance = SolverInstance;

/**
 * Why a solve stopped with a layout: the solver finished, went quiet, hit a limit, or crashed
 * after writing a layout that still passed validation.
 */
export type StopReason = 'finished' | 'quiet-period' | 'time-limit' | 'memory-limit' | 'crashed';

/**
 * What one attempt measured (#124), on the worker's clock: how long the solver ran, when it wrote
 * its first layout, the memory limit it ran under, and its peak resident memory. The peak is a floor
 * (sampled from the kernel's high-water mark while it ran), and unknown when the solver ran under a
 * wrapper or was never sampled. The attempt that ends a job stores them on it.
 */
export interface SolveMetrics {
  readonly runSeconds: number;
  readonly firstLayoutSeconds?: number;
  readonly memoryLimitMb: number;
  readonly peakMemoryMb?: number;
}

/** A solve's failure as stored and announced: the same text in both, within the column's limit. */
export const failureText = (failure: string) => (failure.length <= 2000 ? failure : `${failure.slice(0, 1999)}…`);

/** Claims of one solve job, a crashed worker's included, before it is marked failed. */
export const MAX_SOLVE_ATTEMPTS = 3;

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
}

export type SolveRequest = Partial<SolveSettings>;

/** The request with its defaults filled in, as the job stores it. */
export function solveSettings(request: SolveRequest): SolveSettings {
  return {
    mode: request.mode ?? 'interactive',
    stopMethod: request.stopMethod ?? 'auto',
    ...(request.timeLimitSeconds !== undefined && { timeLimitSeconds: request.timeLimitSeconds }),
    ...(request.minimumSeconds !== undefined && { minimumSeconds: request.minimumSeconds }),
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

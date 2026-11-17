import type { LayoutInstance } from '@shearpath/solver-adapter';

// A live solve (ADR 0009, ADR 0010): what the planner asks for, what the job snapshots for the
// solver, and how a solve ends.

/** How long a solve may run and how it decides to stop (Quiet-Period Stop). */
export interface SolveSettings {
  /** Interactive solves are short and the planner waits; background ones may run long. */
  readonly mode: 'interactive' | 'background';
  /** `auto` picks the quiet period by job size; `quiet` always uses one; `fixed` runs to the cap. */
  readonly stopMethod: 'auto' | 'quiet' | 'fixed';
  /** The hard cap on one attempt's run time. */
  readonly timeLimitSeconds: number;
}

export type SolveRequest = Partial<SolveSettings>;

const DEFAULT_TIME_LIMIT_SECONDS = { interactive: 60, background: 600 } as const;

/** The request with its defaults filled in, as the job stores it. */
export function solveSettings(request: SolveRequest): SolveSettings {
  const mode = request.mode ?? 'interactive';
  return { mode, stopMethod: request.stopMethod ?? 'auto', timeLimitSeconds: request.timeLimitSeconds ?? DEFAULT_TIME_LIMIT_SECONDS[mode] };
}

/** The job as the solver sees it, snapshotted when the solve is requested, with the profile's cuts. */
export interface SolveInstance extends LayoutInstance {
  readonly kerfMm: number;
  readonly edgeTrimMm: number;
  readonly firstCut: 'any' | 'vertical' | 'horizontal';
}

/** Why a solve stopped with a layout: the solver finished, went quiet, or hit a limit. */
export type StopReason = 'finished' | 'quiet-period' | 'time-limit' | 'memory-limit';

/** A solve's failure as stored and announced: the same text in both, within the column's limit. */
export const failureText = (failure: string) => (failure.length <= 2000 ? failure : `${failure.slice(0, 1999)}…`);

/** Claims of one solve job, a crashed worker's included, before it is marked failed. */
export const MAX_SOLVE_ATTEMPTS = 3;

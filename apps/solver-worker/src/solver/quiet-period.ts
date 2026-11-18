import type { SolveSettings } from '@shearpath/planning';

// The quiet-period stop (vault: Quiet-Period Stop): once a layout exists, stop when nothing better
// has come for max(W, k × t_last), t_last being when the last improvement came. Before the first
// layout the clock doesn't run. The window depends on the job's expected sheets; large jobs also
// run a minimum time, because their late gains come after long quiet stretches.

export interface StopPlan {
  /** W: the shortest quiet window, in seconds. */
  readonly windowSeconds: number;
  /** k: how much a late improvement lengthens the window. */
  readonly factor: number;
  /** No quiet stop before this many seconds. */
  readonly minimumSeconds: number;
  /** The hard cap: the solver's own time limit. */
  readonly capSeconds: number;
  /** False for `fixed`: run to the cap. */
  readonly quiet: boolean;
}

/** The plan for a job of this size under these settings. The cap is always the request's. */
export function stopPlan(expectedSheets: number, settings: SolveSettings): StopPlan {
  const capSeconds = settings.timeLimitSeconds;
  if (settings.stopMethod === 'fixed') return { windowSeconds: capSeconds, factor: 1, minimumSeconds: capSeconds, capSeconds, quiet: false };
  if (settings.stopMethod === 'quiet') return { windowSeconds: 60, factor: 1, minimumSeconds: 0, capSeconds, quiet: true };
  if (expectedSheets <= 5) return { windowSeconds: 30, factor: 1, minimumSeconds: 0, capSeconds, quiet: true };
  if (expectedSheets <= 50) return { windowSeconds: 60, factor: 1, minimumSeconds: 0, capSeconds, quiet: true };
  return { windowSeconds: 60, factor: 1, minimumSeconds: 300, capSeconds, quiet: true };
}

/** Whether to stop now, `elapsedSeconds` into the run, given when the last improvement came (if any). */
export function quietLongEnough(plan: StopPlan, elapsedSeconds: number, lastImprovementSeconds: number | undefined): boolean {
  if (!plan.quiet || lastImprovementSeconds === undefined || elapsedSeconds < plan.minimumSeconds) return false;
  const window = Math.max(plan.windowSeconds, plan.factor * lastImprovementSeconds);
  return elapsedSeconds - lastImprovementSeconds >= window;
}

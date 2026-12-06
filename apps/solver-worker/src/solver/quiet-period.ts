import type { SolveSettings } from '@shearpath/planning';

// The quiet-period stop (vault: Quiet-Period Stop): once a layout exists, stop when nothing better
// has come for max(W, k × t_last), t_last being when the last improvement came. Before the first
// layout the clock doesn't run. The window, a minimum run and the cap depend on the job's expected
// sheets; large jobs run a minimum time, because their late gains come after long quiet stretches.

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

/** The vault's table: small (≤ 5 expected sheets), medium (6–50) and large jobs. */
function bySize(expectedSheets: number) {
  if (expectedSheets <= 5) return { windowSeconds: 30, minimumSeconds: 0, capSeconds: 120 };
  if (expectedSheets <= 50) return { windowSeconds: 60, minimumSeconds: 0, capSeconds: 300 };
  return { windowSeconds: 60, minimumSeconds: 300, capSeconds: 900 };
}

/**
 * The plan for a job of this size under these settings. A cap or minimum run the planner set wins
 * over the table's, and the minimum run shrinks to fit under the cap.
 */
export function stopPlan(expectedSheets: number, settings: SolveSettings): StopPlan {
  const size = bySize(expectedSheets);
  const capSeconds = settings.timeLimitSeconds ?? size.capSeconds;
  const minimumSeconds = settings.stopMethod === 'auto' ? Math.min(settings.minimumSeconds ?? size.minimumSeconds, capSeconds) : 0;
  return { windowSeconds: size.windowSeconds, factor: 1, minimumSeconds, capSeconds, quiet: settings.stopMethod !== 'fixed' };
}

/**
 * Whether to stop now, `elapsedSeconds` into the run, given when the last improvement came (if
 * any), both on the worker's clock.
 */
export function quietLongEnough(plan: StopPlan, elapsedSeconds: number, lastImprovementSeconds: number | undefined): boolean {
  if (!plan.quiet || lastImprovementSeconds === undefined || elapsedSeconds < plan.minimumSeconds) return false;
  const window = Math.max(plan.windowSeconds, plan.factor * lastImprovementSeconds);
  return elapsedSeconds - lastImprovementSeconds >= window;
}

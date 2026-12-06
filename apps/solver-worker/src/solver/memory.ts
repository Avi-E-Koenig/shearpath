import { largestSolveMb, type SolveSettings } from '@shearpath/planning';
import type { Config } from '../config.ts';

/**
 * The memory limit one solve runs under: what its request set, or the worker's default. More than
 * the container leaves one solve would risk an OOM kill of the worker and every solve it runs, so
 * such a solve is failed, not run, whichever set it. The api refuses such requests and the worker's
 * config refuses such a default; this catches a job queued before the workers' limit was lowered.
 */
export function solveMemory(
  settings: SolveSettings,
  config: Pick<Config, 'SOLVER_MEMORY_MB' | 'SOLVER_WORKER_MEMORY' | 'SOLVER_CONCURRENCY'>,
): { readonly kind: 'ok'; readonly mb: number } | { readonly kind: 'too-large'; readonly reason: string } {
  const mb = settings.memoryMb ?? config.SOLVER_MEMORY_MB;
  const largest = largestSolveMb(config.SOLVER_WORKER_MEMORY, config.SOLVER_CONCURRENCY);
  if (mb > largest) {
    return { kind: 'too-large', reason: `the solve asked for ${mb} MB of memory; the solver workers give one solve at most ${largest} MB` };
  }
  return { kind: 'ok', mb };
}

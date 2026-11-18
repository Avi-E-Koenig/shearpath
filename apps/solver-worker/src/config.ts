import { z } from 'zod';

/** Read only from the environment (ADR 0008). Credentials never get defaults (ADR 0021). */
const Config = z.object({
  HEALTH_PORT: z.coerce.number().int().default(8081),
  // Solves each worker runs at once, each in its own child process (ADR 0010).
  SOLVER_CONCURRENCY: z.coerce.number().int().positive().default(1),
  // The PackingSolver binary, copied into the worker's image from the pinned solver image.
  SOLVER_BINARY: z.string().min(1).default('packingsolver_rectangleguillotine'),
  // The commit that binary was built from, recorded with every candidate (Solver Version Pin).
  SOLVER_COMMIT: z.string().regex(/^[0-9a-f]{40}$/, 'SOLVER_COMMIT must be a 40-character commit').optional(),
  // Each solve's memory limit, which PackingSolver enforces itself (ADR 0010: 1 GiB by default).
  SOLVER_MEMORY_MB: z.coerce.number().int().positive().default(1024),
  // How often an idle worker looks for queued jobs.
  SOLVER_POLL_MS: z.coerce.number().int().positive().default(1000),
  // An attempt's lease; it is renewed every third of it while the solve runs.
  SOLVER_LEASE_SECONDS: z.coerce.number().positive().default(30),
});
export type Config = z.infer<typeof Config>;

export const loadConfig = (): Config => Config.parse(process.env);

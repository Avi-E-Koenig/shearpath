import { z } from 'zod';

/** Read only from the environment (ADR 0008). Credentials never get defaults (ADR 0021). */
const Config = z.object({
  HEALTH_PORT: z.coerce.number().int().default(8081),
  // Solves each worker runs at once, each in its own child process (ADR 0010).
  SOLVER_CONCURRENCY: z.coerce.number().int().positive().default(1),
});
export type Config = z.infer<typeof Config>;

export const loadConfig = (): Config => Config.parse(process.env);

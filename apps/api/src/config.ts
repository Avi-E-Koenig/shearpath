import { z } from 'zod';

/**
 * One config for both commands, api and events, read only from the environment (ADR 0008).
 * Credentials never get defaults (ADR 0021).
 */
const Config = z.object({
  PORT: z.coerce.number().int().default(3000),
  // The events command has no HTTP API of its own, only GET /health.
  HEALTH_PORT: z.coerce.number().int().default(8081),
});
export type Config = z.infer<typeof Config>;

export const loadConfig = (): Config => Config.parse(process.env);

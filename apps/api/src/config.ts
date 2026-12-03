import { z } from 'zod';

/**
 * One config for both commands, api and events, read only from the environment (ADR 0008).
 * Credentials never get defaults (ADR 0021).
 */
const Config = z.object({
  PORT: z.coerce.number().int().default(3000),
  // The events command has no HTTP API of its own, only GET /health.
  HEALTH_PORT: z.coerce.number().int().default(8081),
  // How often the events command's outbox publisher looks for new events once it has drained them.
  OUTBOX_POLL_MS: z.coerce.number().int().positive().default(250),
  // Sessions (ADR 0022): every session ends this long after it was created.
  SESSION_MAX_AGE_HOURS: z.coerce.number().positive().default(12),
  // The session cookie is Secure unless this is false: only local runs over plain http turn it off.
  SESSION_COOKIE_SECURE: z.enum(['true', 'false']).default('true').transform((value) => value === 'true'),
});
export type Config = z.infer<typeof Config>;

export const loadConfig = (): Config => Config.parse(process.env);

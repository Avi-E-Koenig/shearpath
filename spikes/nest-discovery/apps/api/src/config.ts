import { z } from 'zod';

/** One config for both commands, api and events. */
const Config = z.object({
  // No credential defaults: they come only from the environment (ADR 0021).
  DATABASE_URL: z.string(),
  // Only the events command connects with it, so only events requires it (requireSetting).
  EVENTS_DATABASE_URL: z.string().optional(),
  EVENTS_POLL_MS: z.coerce.number().int().positive().default(200),
  PORT: z.coerce.number().int().default(3000),
});
export type Config = z.infer<typeof Config>;

export const loadConfig = (): Config => Config.parse(process.env);

/** A setting only some commands need; fails with its name when that command starts without it. */
export function requireSetting(value: string | undefined, name: string): string {
  if (!value) throw new Error(`${name} is not set; run pnpm env:init`);
  return value;
}

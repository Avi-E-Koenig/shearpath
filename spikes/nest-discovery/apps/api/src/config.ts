import { z } from 'zod';

/** One config for both commands, api and events. */
const Config = z.object({
  DATABASE_URL: z.string().default('postgres://shearpath_app:app@localhost:5418/shearpath_test'),
  EVENTS_DATABASE_URL: z.string().default('postgres://shearpath_events:events@localhost:5418/shearpath_test'),
  EVENTS_POLL_MS: z.coerce.number().int().positive().default(200),
  PORT: z.coerce.number().int().default(3000),
});
export type Config = z.infer<typeof Config>;

export const loadConfig = (): Config => Config.parse(process.env);

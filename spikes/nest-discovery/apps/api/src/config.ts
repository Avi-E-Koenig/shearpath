import { z } from 'zod';

const Config = z.object({
  // No default: credentials come only from the environment (ADR 0021).
  DATABASE_URL: z.string(),
});
export type Config = z.infer<typeof Config>;

export const loadConfig = (): Config => Config.parse(process.env);

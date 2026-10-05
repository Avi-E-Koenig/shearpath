import { z } from 'zod';

const Config = z.object({
  DATABASE_URL: z.string().default('postgres://shearpath_app:app@localhost:5418/shearpath_test'),
  PORT: z.coerce.number().int().default(3000),
});
export type Config = z.infer<typeof Config>;

export const loadConfig = (): Config => Config.parse(process.env);

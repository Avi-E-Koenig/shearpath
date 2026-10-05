import { z } from 'zod';

const Config = z.object({
  DATABASE_URL: z.string().default('postgres://shearpath_app:app@localhost:5418/shearpath_test'),
});
export type Config = z.infer<typeof Config>;

export const loadConfig = (): Config => Config.parse(process.env);

// Runs before every test file. Secrets come from the environment (ADR 0021): .env locally,
// GitHub secrets in CI; variables already set win over the file. Unset URLs point at the
// local test cluster.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const envFile = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set; run pnpm env:init`);
  return value;
}

const testDatabase = (user: string, password: string) =>
  `postgres://${user}:${password}@localhost:5418/shearpath_test`;

process.env.DATABASE_URL ??= testDatabase('shearpath_app', required('APP_DB_PASSWORD'));
process.env.EVENTS_DATABASE_URL ??= testDatabase('shearpath_events', required('EVENTS_DB_PASSWORD'));
process.env.ADMIN_DATABASE_URL ??= testDatabase('postgres', required('POSTGRES_PASSWORD'));

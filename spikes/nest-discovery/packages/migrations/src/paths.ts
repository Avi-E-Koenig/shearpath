import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const spikeRoot = fileURLToPath(new URL('../../../', import.meta.url));
/** The folder the dbmate container mounts as /db. */
export const dbRoot = `${spikeRoot}db/`;
export const migrationsDir = `${dbRoot}migrations/`;
export const schemaFile = `${dbRoot}schema.sql`;
/** The build's recorded set of required migrations, written with the schema snapshot. */
export const requiredFile = `${dbRoot}required-migrations.txt`;

// Secrets come from the environment (ADR 0021): .env locally, GitHub secrets in CI.
// Variables already set win over the file.
const envFile = `${spikeRoot}.env`;
if (existsSync(envFile)) process.loadEnvFile(envFile);

/** A secret from the environment; there are no defaults. */
export function secret(name: 'POSTGRES_PASSWORD' | 'APP_DB_PASSWORD' | 'READONLY_DB_PASSWORD'): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set; run pnpm env:init`);
  return value;
}

/** A role's URL for one database, from the host. */
export function databaseUrl(database: string, role: 'shearpath_app' | 'shearpath_readonly'): string {
  const password = secret(role === 'shearpath_app' ? 'APP_DB_PASSWORD' : 'READONLY_DB_PASSWORD');
  return `postgres://${role}:${password}@localhost:5418/${database}`;
}

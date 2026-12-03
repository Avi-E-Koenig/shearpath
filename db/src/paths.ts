import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
/** The folder the dbmate container mounts as /db. */
export const dbRoot = `${repoRoot}db/`;
export const migrationsDir = `${dbRoot}migrations/`;
export const schemaFile = `${dbRoot}schema.sql`;
/** The build's recorded set of required migrations, written with the schema snapshot. */
export const requiredFile = `${dbRoot}required-migrations.txt`;

// Secrets come from the environment (ADR 0021): .env locally, GitHub secrets in CI.
// Variables already set win over the file.
const envFile = `${repoRoot}.env`;
if (existsSync(envFile)) process.loadEnvFile(envFile);

export const SECRET_NAMES = [
  'POSTGRES_PASSWORD',
  'MIGRATOR_DB_PASSWORD',
  'APP_DB_PASSWORD',
  'EVENTS_DB_PASSWORD',
  'SOLVER_DB_PASSWORD',
  'AUTH_DB_PASSWORD',
  'READONLY_DB_PASSWORD',
] as const;

/** A secret from the environment; there are no defaults. */
export function secret(name: (typeof SECRET_NAMES)[number]): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set; run pnpm env:init`);
  return value;
}

const PASSWORD_OF = {
  shearpath_app: 'APP_DB_PASSWORD',
  shearpath_events: 'EVENTS_DB_PASSWORD',
  shearpath_solver: 'SOLVER_DB_PASSWORD',
  shearpath_auth: 'AUTH_DB_PASSWORD',
  shearpath_readonly: 'READONLY_DB_PASSWORD',
  // Tests only: to arrange rows and locks that no service role may touch.
  postgres: 'POSTGRES_PASSWORD',
} as const;
export type LoginRole = keyof typeof PASSWORD_OF;

/** A role's credentials; the host and port come from the Compose cluster (`databaseConfig`). */
export const login = (user: LoginRole) => ({ user, password: secret(PASSWORD_OF[user]) });

/** Each environment is a database on its cluster: dev → shearpath_dev (ADR 0014). */
export function databaseOf(env: string | undefined): string {
  if (!env || !/^[a-z]+$/.test(env)) throw new Error('usage: <command> <env>, for example dev');
  return `shearpath_${env}`;
}

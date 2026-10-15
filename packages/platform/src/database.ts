import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';

export type Sql = postgres.Sql;

/** Where a service's role connects. Each service has its own role (ADR 0020). */
export interface DatabaseConfig {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password: string;
}

/**
 * The connection from DB_HOST, DB_PORT (default 5432), DB_NAME, DB_USER and DB_PASSWORD, the
 * same names in every service. Credentials never get defaults (ADR 0021).
 */
export function loadDatabaseConfig(env: NodeJS.ProcessEnv = process.env): DatabaseConfig {
  const required = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`${name} is not set`);
    return value;
  };
  const port = Number(env.DB_PORT ?? 5432);
  if (!Number.isInteger(port) || port <= 0) throw new Error('DB_PORT is not a port number');
  return {
    host: required('DB_HOST'),
    port,
    database: required('DB_NAME'),
    user: required('DB_USER'),
    password: required('DB_PASSWORD'),
  };
}

/** A postgres.js pool (ADR 0018). */
export function connect(config: DatabaseConfig): Sql {
  return postgres({ ...config, max: 5, onnotice: () => {} });
}

/** The build's recorded set, written with db/schema.sql by `pnpm db:snapshot` (ADR 0019). */
export const requiredMigrationsFile = fileURLToPath(new URL('../../../db/required-migrations.txt', import.meta.url));

/** Every migration version a build requires, not just the highest (ADR 0019). */
export async function readRequiredMigrations(file = requiredMigrationsFile): Promise<string[]> {
  return (await readFile(file, 'utf8')).split('\n').filter(Boolean);
}

/** Required versions the database hasn't applied. Newer, unknown versions are fine. */
export async function missingMigrations(sql: Sql, required: readonly string[]): Promise<string[]> {
  if (required.length === 0) return [];
  const rows = await sql<{ version: string }[]>`select version from public.schema_migrations`;
  const applied = new Set(rows.map((row) => row.version));
  return required.filter((version) => !applied.has(version));
}

export class MissingMigrations extends Error {
  readonly missing: readonly string[];
  constructor(missing: readonly string[]) {
    super(`missing required migrations: ${missing.join(', ')}`);
    this.name = 'MissingMigrations';
    this.missing = missing;
  }
}

/** The startup check, and the first half of deploy:check: every required version is applied. */
export async function assertMigrated(sql: Sql, required: readonly string[]): Promise<void> {
  const missing = await missingMigrations(sql, required);
  if (missing.length > 0) throw new MissingMigrations(missing);
}

/**
 * Connects and runs the startup check (ADR 0019): `api`, `events` and `solver-worker` refuse to
 * start if a migration the build requires is missing. Closes the pool if the check fails.
 */
export async function openDatabase(config: DatabaseConfig, required?: readonly string[]): Promise<Sql> {
  const sql = connect(config);
  try {
    await assertMigrated(sql, required ?? (await readRequiredMigrations()));
    return sql;
  } catch (error) {
    await sql.end();
    throw error;
  }
}

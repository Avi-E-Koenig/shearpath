import { readdir, readFile } from 'node:fs/promises';
import { requiredFile } from './paths.ts';
import type postgres from 'postgres';

/** dbmate migration files in `dir`, oldest version first. */
export async function migrationFiles(dir: string): Promise<string[]> {
  return (await readdir(dir)).filter((file) => /^\d+_.*\.sql$/.test(file)).sort();
}

/**
 * The full set of migrations a build needs: every version in its migrations folder,
 * not just the highest, because a migration merged later can carry an older timestamp (ADR 0019).
 */
export async function requiredMigrations(dir: string): Promise<string[]> {
  return (await migrationFiles(dir)).map((file) => file.slice(0, file.indexOf('_')));
}

/** The set recorded with the build's schema snapshot (`pnpm db:snapshot`). */
export async function recordedRequiredMigrations(): Promise<string[]> {
  return (await readFile(requiredFile, 'utf8')).split('\n').filter(Boolean);
}

/** Required versions the database hasn't applied. Newer, unknown versions are fine. */
export async function missingMigrations(sql: postgres.Sql, required: string[]): Promise<string[]> {
  if (required.length === 0) return [];
  const rows = await sql<{ version: string }[]>`select version from public.schema_migrations`;
  const applied = new Set(rows.map((r) => r.version));
  return required.filter((version) => !applied.has(version));
}

export class MissingMigrations extends Error {
  readonly missing: string[];
  constructor(missing: string[]) {
    super(`missing required migrations: ${missing.join(', ')}`);
    this.missing = missing;
  }
}

/** The services' startup check and the first half of deploy:check: every required version applied. */
export async function assertMigrated(sql: postgres.Sql, required: string[]): Promise<void> {
  const missing = await missingMigrations(sql, required);
  if (missing.length > 0) throw new MissingMigrations(missing);
}

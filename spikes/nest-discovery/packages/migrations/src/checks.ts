import { cp, mkdir, readFile, rm } from 'node:fs/promises';
import postgres from 'postgres';
import { createScratchDatabase, dbmate, dropDatabase, dumpSchema, psql } from './docker.ts';
import { databaseUrl, dbRoot, schemaFile } from './paths.ts';
import { assertMigrated, migrationFiles, MissingMigrations, recordedRequiredMigrations } from './required.ts';

/** Lines only in `expected` (-) and only in `actual` (+): enough to see what drifted. */
function lineDiff(expected: string, actual: string): string {
  const a = new Set(expected.split('\n'));
  const b = new Set(actual.split('\n'));
  return [
    ...[...a].filter((l) => l && !b.has(l)).map((l) => `- ${l}`),
    ...[...b].filter((l) => l && !a.has(l)).map((l) => `+ ${l}`),
  ].join('\n');
}

/**
 * Applies each migration on a scratch database, reverses it, checks the schema is back to
 * what it was, then applies it again (ADR 0019). Returns the versions it checked.
 */
export async function roundTrip(dir: string): Promise<string[]> {
  const files = await migrationFiles(dir);
  const db = await createScratchDatabase('roundtrip');
  const steps = `${dbRoot}.roundtrip/${db}/`;
  try {
    await mkdir(steps, { recursive: true });
    // dbmate creates this table on its first run; creating it first keeps it out of the first diff.
    await psql(db, 'CREATE TABLE public.schema_migrations (version varchar NOT NULL PRIMARY KEY)');
    for (const file of files) {
      // dbmate can't stop at a version, so each step sees only the migrations up to this one.
      await cp(`${dir}${file}`, `${steps}${file}`);
      const before = await dumpSchema(db);
      await dbmate(db, ['up'], steps);
      await dbmate(db, ['rollback'], steps);
      const after = await dumpSchema(db);
      if (after !== before) throw new Error(`${file}: its reverse did not restore the schema:\n${lineDiff(before, after)}`);
      await dbmate(db, ['up'], steps);
    }
    return files.map((file) => file.slice(0, file.indexOf('_')));
  } finally {
    await rm(steps, { recursive: true, force: true });
    await dropDatabase(db);
  }
}

/** Compares a database's schema, owners and grants with the committed snapshot. */
export async function schemaCheck(database: string, user = 'postgres'): Promise<void> {
  const [expected, actual] = await Promise.all([readFile(schemaFile, 'utf8'), dumpSchema(database, user)]);
  if (actual !== expected) throw new Error(`${database}: schema differs from db/schema.sql:\n${lineDiff(expected, actual)}`);
}

/**
 * The deploy gate (ADR 0019): refuses unless every migration the build recorded as required is
 * applied and the schema matches the build's snapshot exactly. Runs as shearpath_readonly.
 * Newer migrations pass the first test but, if they change the schema, fail the second.
 */
export async function deployCheck(database: string, required?: string[]): Promise<void> {
  const sql = postgres(databaseUrl(database, 'shearpath_readonly'), { max: 1 });
  try {
    await assertMigrated(sql, required ?? (await recordedRequiredMigrations()));
  } catch (error) {
    throw error instanceof MissingMigrations ? new Error(`${database}: ${error.message}`) : error;
  } finally {
    await sql.end();
  }
  await schemaCheck(database, 'shearpath_readonly');
}

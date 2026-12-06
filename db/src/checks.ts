import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { assertMigrated, connect, MissingMigrations, readRequiredMigrations } from '@shearpath/platform';
import { createScratchDatabase, databaseConfig, dbmate, dropDatabase, dumpSchema, psql, withDbmate } from './docker.ts';
import { dbRoot, migrationsDir, requiredFile, schemaFile } from './paths.ts';

/** dbmate migration files in `dir`, oldest version first. */
export async function migrationFiles(dir: string): Promise<string[]> {
  return (await readdir(dir)).filter((file) => /^\d+_.*\.sql$/.test(file)).sort();
}

/**
 * The full set of migrations a build needs: every version in its migrations folder, not just the
 * highest, because a migration merged later can carry an older timestamp (ADR 0019).
 */
export async function requiredMigrations(dir = migrationsDir): Promise<string[]> {
  return (await migrationFiles(dir)).map((file) => file.slice(0, file.indexOf('_')));
}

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
 * Applies each migration on a scratch database, reverses it, checks the schema is back to what it
 * was, then applies it again (ADR 0019). Returns the versions it checked.
 */
export async function roundTrip(dir = migrationsDir): Promise<string[]> {
  const files = await migrationFiles(dir);
  const db = await createScratchDatabase('roundtrip');
  const steps = `${dbRoot}.roundtrip/${db}/`;
  try {
    await mkdir(steps, { recursive: true });
    // dbmate creates this table on its first run, as the migrator; creating it first, the same
    // way, keeps it out of the first diff.
    await psql(db, 'SET ROLE shearpath_migrator; CREATE TABLE public.schema_migrations (version varchar PRIMARY KEY)');
    await withDbmate(db, async (dbmate) => {
      for (const file of files) {
        // dbmate can't stop at a version, so each step sees only the migrations up to this one.
        await cp(`${dir}${file}`, `${steps}${file}`);
        const before = await dumpSchema(db);
        await dbmate(['up'], steps);
        await dbmate(['rollback'], steps);
        const after = await dumpSchema(db);
        if (after !== before) throw new Error(`${file}: its reverse did not restore the schema:\n${lineDiff(before, after)}`);
        await dbmate(['up'], steps);
      }
    });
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
  const sql = connect(await databaseConfig(database, 'shearpath_readonly'));
  try {
    await assertMigrated(sql, required ?? (await readRequiredMigrations(requiredFile)));
  } catch (error) {
    throw error instanceof MissingMigrations ? new Error(`${database}: ${error.message}`) : error;
  } finally {
    await sql.end();
  }
  await schemaCheck(database, 'shearpath_readonly');
}

/**
 * Reverses one applied migration by hand (runbook step 4): its `-- migrate:down` SQL, as the
 * migrator, and the removal of its row from schema_migrations, in one transaction, so the
 * database never shows the schema reversed but the version still applied, or the reverse. For
 * the case `dbmate rollback` can't handle: it only reverses the highest applied version, and a
 * batch can add an older one.
 */
export async function reverseMigration(database: string, version: string, dir = migrationsDir): Promise<void> {
  if (!/^\d+$/.test(version)) throw new Error(`${version} is not a migration version`);
  const file = (await readdir(dir)).find((f) => f.startsWith(`${version}_`) && f.endsWith('.sql'));
  if (!file) throw new Error(`no migration file for ${version} in ${dir}`);
  const down = /^-- migrate:down[^\n]*\n([\s\S]*)/m.exec(await readFile(`${dir}${file}`, 'utf8'))?.[1]?.trim();
  if (!down) throw new Error(`${file} has no -- migrate:down section`);
  const applied = await psql(database, `SELECT count(*) FROM public.schema_migrations WHERE version = '${version}'`);
  if (applied.trim() !== '1') throw new Error(`${version} is not applied in ${database}`);
  // The version is digits only (checked above), so it is safe in the statement text.
  await psql(
    database,
    `SET LOCAL ROLE shearpath_migrator;\n${down}\n;\nDELETE FROM public.schema_migrations WHERE version = '${version}';`,
    { singleTransaction: true },
  );
}

/** What a build records: the schema snapshot and the full set of migrations it requires. */
export async function snapshot(): Promise<void> {
  const db = await createScratchDatabase('snapshot');
  try {
    await dbmate(db, ['up']);
    await writeFile(schemaFile, await dumpSchema(db));
  } finally {
    await dropDatabase(db);
  }
  await writeFile(requiredFile, `${(await requiredMigrations()).join('\n')}\n`);
}

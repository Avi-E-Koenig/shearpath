import { cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { afterAll, describe, expect, it } from 'vitest';
import {
  createScratchDatabase,
  dbmate,
  dbRoot,
  deployCheck,
  dropDatabase,
  dumpSchema,
  migrationsDir,
  normalizeDump,
  psql,
  recordedRequiredMigrations,
  requiredMigrations,
  reverseMigration,
  roundTrip,
  schemaCheck,
} from '../src/index.ts';

const scratch: string[] = [];
async function migratedScratch(): Promise<string> {
  const db = await createScratchDatabase();
  scratch.push(db);
  await dbmate(db, ['up']);
  return db;
}

afterAll(async () => {
  for (const db of scratch) await dropDatabase(db);
  await rm(`${dbRoot}.fixtures`, { recursive: true, force: true });
});

describe('the round trip: apply, reverse, compare, apply again', () => {
  it('passes for every migration in db/migrations', async () => {
    await expect(roundTrip(migrationsDir)).resolves.toEqual(await requiredMigrations(migrationsDir));
  });

  it("fails when a reverse doesn't restore the schema", async () => {
    const dir = `${dbRoot}.fixtures/broken-reverse/`;
    await mkdir(dir, { recursive: true });
    for (const file of await readdir(migrationsDir)) await cp(`${migrationsDir}${file}`, `${dir}${file}`);
    await writeFile(
      `${dir}20261005140000_broken_reverse.sql`,
      '-- migrate:up\nCREATE INDEX sheet_material ON inventory.sheet (material);\n\n-- migrate:down\n-- forgot DROP INDEX\n',
    );
    await expect(roundTrip(dir)).rejects.toThrow(/20261005140000_broken_reverse\.sql.*did not restore the schema/s);
  });
});

describe('the schema check against the committed db/schema.sql', () => {
  it('passes for a database migrated from empty', async () => {
    await expect(schemaCheck(await migratedScratch())).resolves.toBeUndefined();
  });

  it('fails when the schema drifts, including a grant', async () => {
    const db = await migratedScratch();
    await psql(db, 'REVOKE SELECT ON inventory.sheet FROM shearpath_readonly');
    await expect(schemaCheck(db)).rejects.toThrow(/GRANT SELECT ON TABLE inventory\.sheet TO shearpath_readonly/);
  });
});

describe('deploy:check', () => {
  it('passes when every required migration is applied and the schema matches', async () => {
    await expect(deployCheck(await migratedScratch())).resolves.toBeUndefined();
  });

  it('uses the set recorded with the build, which matches the migrations folder', async () => {
    expect(await recordedRequiredMigrations()).toEqual(await requiredMigrations(migrationsDir));
  });

  it('refuses when an older-timestamped required migration is missing', async () => {
    // Every migration applied, then a build arrives with a migration merged later from another
    // branch whose timestamp sits between the two already applied.
    const db = await migratedScratch();
    const [oldest, newest] = await requiredMigrations(migrationsDir);
    const lateMerged = String(BigInt(oldest!) + 1n);
    const check = deployCheck(db, [oldest!, lateMerged, newest!]);
    await expect(check).rejects.toThrow(new RegExp(`missing required migrations: ${lateMerged}$`));
  });

  it("refuses when the schema doesn't match the build's snapshot", async () => {
    const db = await migratedScratch();
    await psql(db, 'ALTER TABLE inventory.sheet ADD COLUMN note text');
    await expect(deployCheck(db)).rejects.toThrow(/schema differs/);
  });
});

/** A copy of db/migrations plus extra files, under db/ so the dbmate container can see it. */
async function fixtureDir(name: string, extra: Record<string, string>): Promise<string> {
  const dir = `${dbRoot}.fixtures/${name}/`;
  await mkdir(dir, { recursive: true });
  for (const file of await readdir(migrationsDir)) await cp(`${migrationsDir}${file}`, `${dir}${file}`);
  for (const [file, sql] of Object.entries(extra)) await writeFile(`${dir}${file}`, sql);
  return dir;
}

const appliedSet = async (db: string) =>
  (await psql(db, 'SELECT version FROM public.schema_migrations ORDER BY version')).trim().split('\n');

describe('reversing a batch that added an older migration (RUNBOOK step 4)', () => {
  it('reverses it with its record, keeps the earlier migrations, and lets it apply again', async () => {
    const [, newest] = await requiredMigrations(migrationsDir);
    // Merged late from another branch: its timestamp sits below a migration already applied.
    const late = `${BigInt(newest!) - 1n}_late_merge.sql`;
    const lateVersion = late.slice(0, late.indexOf('_'));
    const lateSql = '-- migrate:up\nCREATE TABLE inventory.late_note (note text);\n\n-- migrate:down\nDROP TABLE inventory.late_note;\n';
    const batch = await fixtureDir('late-batch', {
      [late]: lateSql,
      '29991231000000_fails.sql': '-- migrate:up\nSELECT 1/0;\n\n-- migrate:down\nSELECT 1;\n',
    });

    // The previous release, then a batch whose second migration fails.
    const db = await migratedScratch();
    const before = await appliedSet(db);
    const schemaBefore = await dumpSchema(db);
    await expect(dbmate(db, ['up'], batch)).rejects.toThrow(/division by zero/);
    expect(await appliedSet(db)).toEqual([...before, lateVersion].sort());

    await reverseMigration(db, lateVersion, batch);

    expect(await appliedSet(db)).toEqual(before);
    expect(await dumpSchema(db)).toBe(schemaBefore);
    // Fixed batch: the reversed migration applies again, because its record went with it.
    const fixed = await fixtureDir('late-batch-fixed', { [late]: lateSql });
    await dbmate(db, ['up'], fixed);
    expect(await appliedSet(db)).toEqual([...before, lateVersion].sort());
  });

  it('refuses a version that is not applied', async () => {
    const db = await migratedScratch();
    await expect(reverseMigration(db, '20000101000000')).rejects.toThrow(/no migration file|not applied/);
  });
});

describe('schema normalization', () => {
  const fn = (searchPath: string) => [
    '-- Dumped by pg_dump version 18.6',
    "SET statement_timeout = 0;",
    "SELECT pg_catalog.set_config('search_path', '', false);",
    '',
    '',
    'CREATE FUNCTION public.f() RETURNS void',
    '    LANGUAGE plpgsql',
    '    AS $$',
    'begin',
    `SET search_path TO ${searchPath};`,
    '-- a comment that is code',
    '',
    '',
    'end',
    '$$;',
  ].join('\n');

  it("drops pg_dump's boilerplate but never a line inside a dollar-quoted body", () => {
    const a = normalizeDump(fn('public'));
    expect(a).not.toMatch(/statement_timeout|set_config|Dumped by/);
    expect(a).toContain('SET search_path TO public;\n-- a comment that is code\n\n\nend');
    expect(a).not.toBe(normalizeDump(fn('inventory')));
  });

  it('sees a changed function body in a real dump', async () => {
    const db = await migratedScratch();
    const define = (searchPath: string) =>
      psql(db, `CREATE OR REPLACE FUNCTION public.f() RETURNS void LANGUAGE plpgsql AS $$\nbegin\nSET search_path TO ${searchPath};\nend\n$$`);
    await define('public');
    const first = await dumpSchema(db);
    await define('inventory');
    expect(await dumpSchema(db)).not.toBe(first);
  });
});

describe('credentials in errors', () => {
  it('a failed dbmate run reports the command without the password', async () => {
    const error = (await dbmate('no_such_database_x', ['status']).catch((e: Error) => e)) as Error;
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toMatch(/docker compose run .*dbmate/);
    expect(error.message).toContain('postgres:***@');
    expect(error.message).not.toContain(process.env.POSTGRES_PASSWORD!);
    expect(error.cause).toBeUndefined();
  });
});

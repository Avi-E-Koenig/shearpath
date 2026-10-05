import { cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { afterAll, describe, expect, it } from 'vitest';
import {
  createScratchDatabase,
  dbmate,
  dbRoot,
  deployCheck,
  dropDatabase,
  migrationsDir,
  psql,
  recordedRequiredMigrations,
  requiredMigrations,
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

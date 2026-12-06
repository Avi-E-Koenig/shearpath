import { execFile } from 'node:child_process';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import { promisify } from 'node:util';
import { connect, MissingMigrations, openDatabase, readRequiredMigrations, sql } from '@shearpath/platform';
import { afterAll, describe, expect, it } from 'vitest';
import {
  createScratchDatabase,
  DBMATE_SESSION_LABEL,
  databaseConfig,
  dbmate,
  dbRoot,
  deployCheck,
  dropDatabase,
  dumpSchema,
  migrationsDir,
  normalizeDump,
  psql,
  requiredFile,
  requiredMigrations,
  reverseMigration,
  roundTrip,
  schemaCheck,
  withDbmate,
} from '../src/index.ts';

const docker = async (...args: string[]) => (await promisify(execFile)('docker', args)).stdout.trim();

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

/**
 * A copy of db/migrations plus extra files, under db/ so the dbmate container can see it. `upTo`
 * keeps only the migrations up to that version, for a test that needs no more of them.
 */
async function fixtureDir(name: string, extra: Record<string, string>, { upTo = '' } = {}): Promise<string> {
  const dir = `${dbRoot}.fixtures/${name}/`;
  await mkdir(dir, { recursive: true });
  for (const file of await readdir(migrationsDir)) {
    if (!upTo || file.slice(0, file.indexOf('_')) <= upTo) await cp(`${migrationsDir}${file}`, `${dir}${file}`);
  }
  for (const [file, sql] of Object.entries(extra)) await writeFile(`${dir}${file}`, sql);
  return dir;
}

const appliedSet = async (db: string) =>
  (await psql(db, 'SELECT version FROM public.schema_migrations ORDER BY version')).trim().split('\n');

describe('the round trip: apply, reverse, compare, apply again', () => {
  it('passes for every migration in db/migrations', async () => {
    await expect(roundTrip()).resolves.toEqual(await requiredMigrations());
  });

  it("fails when a reverse doesn't restore the schema", async () => {
    // Only the migration that creates platform.workspace before it: the whole set is the test
    // above's, and would double this one's time (#249). If that migration is renumbered or
    // renamed, this says so rather than failing on a missing table.
    const base = '20261015120000_platform_workspace.sql';
    const baseSql = await readFile(`${migrationsDir}${base}`, 'utf8').catch(() => '');
    expect(baseSql, `${base} must exist and create platform.workspace with a name column`).toMatch(
      /CREATE TABLE platform\.workspace \([^;]*\bname\b/s,
    );
    const dir = await fixtureDir(
      'broken-reverse',
      {
        '29990101000000_broken_reverse.sql':
          '-- migrate:up\nCREATE INDEX workspace_name ON platform.workspace (name);\n\n-- migrate:down\n-- forgot DROP INDEX\n',
      },
      { upTo: base.slice(0, base.indexOf('_')) },
    );
    await expect(roundTrip(dir)).rejects.toThrow(/29990101000000_broken_reverse\.sql.*did not restore the schema/s);
  });
});

describe('withDbmate, the round trip\'s long-lived dbmate container (#249)', () => {
  const owned = (owner: string) => docker('ps', '--all', '--filter', `label=${DBMATE_SESSION_LABEL}=${owner}`, '--format', '{{.ID}}');
  const me = `${hostname()}:${process.pid}`;

  it('labels its container with this process and removes it at the end', async () => {
    const db = await createScratchDatabase();
    scratch.push(db);
    await withDbmate(db, async (dbmate) => {
      await dbmate(['status']);
      expect(await owned(me)).not.toBe('');
    });
    expect(await owned(me)).toBe('');
  });

  it("removes a container whose owner process is gone, but not another live process's", async () => {
    // A pid that has exited: a child that ran and was waited for.
    const { pid: dead } = await new Promise<{ pid: number }>((resolve) => {
      const child = execFile('true');
      child.on('exit', () => resolve({ pid: child.pid! }));
    });
    const start = (owner: string) =>
      docker('run', '--detach', '--rm', '--label', `${DBMATE_SESSION_LABEL}=${owner}`, '--entrypoint', 'sleep', 'ghcr.io/amacneil/dbmate:2.36.0', '120');
    const orphan = await start(`${hostname()}:${dead}`);
    const live = await start(`${hostname()}:1`);
    try {
      const db = await createScratchDatabase();
      scratch.push(db);
      await withDbmate(db, async () => undefined);
      expect(await owned(`${hostname()}:${dead}`)).toBe('');
      expect(await owned(`${hostname()}:1`)).toBe(live.slice(0, 12));
    } finally {
      await docker('rm', '--force', orphan, live).catch(() => undefined);
    }
  });

  it('exits once idle, and a later call says the container is gone, not that dbmate failed', async () => {
    const db = await createScratchDatabase();
    scratch.push(db);
    await withDbmate(
      db,
      async (dbmate) => {
        await dbmate(['status']);
        // The watchdog checks every 5 s: past 2 s idle, it exits within ~7 s.
        await new Promise((resolve) => setTimeout(resolve, 15_000));
        expect(await owned(me)).toBe('');
        const error = await dbmate(['status']).catch((caught: Error) => caught);
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toMatch(/the dbmate container \S+ is gone .*so status did not run/s);
        expect((error as Error).message).not.toMatch(/dbmate status failed/);
      },
      { idleSeconds: 2 },
    );
  });
});

describe('the schema check against the committed db/schema.sql', () => {
  it('passes for a database migrated from empty', async () => {
    await expect(schemaCheck(await migratedScratch())).resolves.toBeUndefined();
  });

  it('fails when the schema drifts, including a grant', async () => {
    const db = await migratedScratch();
    await psql(db, 'REVOKE SELECT ON platform.workspace FROM shearpath_readonly');
    await expect(schemaCheck(db)).rejects.toThrow(/GRANT SELECT ON TABLE platform\.workspace TO shearpath_readonly/);
  });
});

describe('deploy:check', () => {
  it('passes when every required migration is applied and the schema matches', async () => {
    await expect(deployCheck(await migratedScratch())).resolves.toBeUndefined();
  });

  it('uses the set recorded with the build, which matches the migrations folder', async () => {
    expect(await readRequiredMigrations(requiredFile)).toEqual(await requiredMigrations());
  });

  it('refuses when an older-timestamped required migration is missing', async () => {
    // Every migration applied, then a build arrives with a migration merged later from another
    // branch whose timestamp sits below the newest one already applied.
    const db = await migratedScratch();
    const required = await requiredMigrations();
    const lateMerged = String(BigInt(required.at(-1)!) - 1n);
    await expect(deployCheck(db, [...required, lateMerged])).rejects.toThrow(
      new RegExp(`missing required migrations: ${lateMerged}$`),
    );
  });

  it("refuses when the schema doesn't match the build's snapshot", async () => {
    const db = await migratedScratch();
    await psql(db, 'ALTER TABLE platform.workspace ADD COLUMN note text');
    await expect(deployCheck(db)).rejects.toThrow(/schema differs/);
  });
});

describe("the services' startup check", () => {
  it('opens the pool when every required migration is applied, newer ones included', async () => {
    const db = await migratedScratch();
    await psql(db, "INSERT INTO public.schema_migrations VALUES ('29990101000000')");
    const pool = await openDatabase(await databaseConfig(db, 'shearpath_app'));
    await expect(pool.query(sql`select 1 as ok`)).resolves.toEqual([{ ok: 1 }]);
    await pool.end();
  });

  it('refuses to start when a required migration is missing', async () => {
    const db = await migratedScratch();
    const required = [...(await requiredMigrations()), '29990101000000'];
    const opening = openDatabase(await databaseConfig(db, 'shearpath_events'), required);
    await expect(opening).rejects.toThrow(MissingMigrations);
    await expect(opening).rejects.toThrow(/missing required migrations: 29990101000000$/);
  });
});

describe('reversing a failed batch (runbook step 4)', () => {
  it('a batch whose later migration fails is reversed only as far as it got', async () => {
    const db = await migratedScratch();
    const before = await appliedSet(db);
    const schemaBefore = await dumpSchema(db);
    const batch = await fixtureDir('partial-batch', {
      '29990101000000_note.sql': '-- migrate:up\nCREATE TABLE platform.note (body text);\n\n-- migrate:down\nDROP TABLE platform.note;\n',
      '29990102000000_fails.sql': '-- migrate:up\nSELECT 1/0;\n\n-- migrate:down\nSELECT 1;\n',
    });

    // dbmate runs each migration in its own transaction: the first one stays, the failing one leaves nothing.
    await expect(dbmate(db, ['up'], batch)).rejects.toThrow(/division by zero/);
    expect(await appliedSet(db)).toEqual([...before, '29990101000000']);

    // One rollback per migration the batch added, not per migration it planned.
    await dbmate(db, ['rollback'], batch);
    expect(await appliedSet(db)).toEqual(before);
    expect(await dumpSchema(db)).toBe(schemaBefore);
  });

  it('reverses an older migration the batch added, with its record, and lets it apply again', async () => {
    const newest = (await requiredMigrations()).at(-1)!;
    // Merged late from another branch: its timestamp sits below a migration already applied.
    const late = `${BigInt(newest) - 1n}_late_merge.sql`;
    const lateVersion = late.slice(0, late.indexOf('_'));
    const lateSql = '-- migrate:up\nCREATE TABLE platform.late_note (note text);\n\n-- migrate:down\nDROP TABLE platform.late_note;\n';
    const batch = await fixtureDir('late-batch', {
      [late]: lateSql,
      '29991231000000_fails.sql': '-- migrate:up\nSELECT 1/0;\n\n-- migrate:down\nSELECT 1;\n',
    });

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

describe('workspace scoping in the database (ADR 0015, ADR 0020)', () => {
  it('shearpath_app sees only the workspace its transaction sets, and none without one', async () => {
    const db = await migratedScratch();
    const [a, b] = ['00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b'];
    // Real workspaces: active fictional ones are visible to every session, by design (next test).
    await psql(db, `INSERT INTO platform.workspace (id, name, fictional) VALUES ('${a}', 'A', false), ('${b}', 'B', false)`);
    // One connection, so the last query reuses the transaction's connection.
    const pool = connect(await databaseConfig(db, 'shearpath_app'), { max: 1 });
    try {
      await expect(pool.query(sql`select id from platform.workspace`)).resolves.toEqual([]);
      const seen = await pool.transaction('read committed', async (tx) => {
        await tx.query(sql`select set_config('app.workspace_id', ${a}, true)`);
        return tx.query(sql`select id from platform.workspace`);
      });
      expect(seen).toEqual([{ id: a }]);
      // Transaction-local: the next transaction on the same connection sees nothing again.
      await expect(pool.query(sql`select id from platform.workspace`)).resolves.toEqual([]);
    } finally {
      await pool.end();
    }
  });

  it('shows shearpath_app the active fictional workspaces from any session, and no other', async () => {
    const db = await migratedScratch();
    const [demo, retired, real] = [
      '00000000-0000-4000-8000-0000000000d1',
      '00000000-0000-4000-8000-0000000000d2',
      '00000000-0000-4000-8000-0000000000d3',
    ];
    await psql(
      db,
      `INSERT INTO platform.workspace (id, name, fictional, retired_at) VALUES ('${demo}', 'demo', true, NULL), ('${retired}', 'old demo', true, now()), ('${real}', 'real', false, NULL)`,
    );
    const pool = connect(await databaseConfig(db, 'shearpath_app'));
    try {
      await expect(pool.query(sql`select id from platform.workspace`)).resolves.toEqual([{ id: demo }]);
    } finally {
      await pool.end();
    }
  });

  it("lets shearpath_app create only the workspace its transaction is scoped to, and never switch off row-level security", async () => {
    const db = await migratedScratch();
    const pool = connect(await databaseConfig(db, 'shearpath_app'));
    try {
      await expect(pool.query(sql`insert into platform.workspace (name, fictional) values ('x', true)`)).rejects.toThrow(
        /violates row-level security policy/,
      );
      // Without BYPASSRLS, switching it off makes every query on a policy table fail, not see more.
      const unscoped = pool.transaction('read committed', async (tx) => {
        await tx.query(sql`set local row_security = off`);
        return tx.query(sql`select id from platform.workspace`);
      });
      await expect(unscoped).rejects.toThrow(/would be affected by row-level security policy/);
    } finally {
      await pool.end();
    }
  });
});

describe('schema normalization', () => {
  const fn = (searchPath: string) =>
    [
      '-- Dumped by pg_dump version 18.6',
      'SET statement_timeout = 0;',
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
    expect(a).not.toBe(normalizeDump(fn('platform')));
  });
});

describe('credentials in errors', () => {
  it('a failed dbmate run reports the command without the password', async () => {
    const error = (await dbmate('no_such_database_x', ['status']).catch((e: Error) => e)) as Error;
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toMatch(/docker compose .*run .*dbmate/);
    expect(error.message).not.toContain(process.env.MIGRATOR_DB_PASSWORD!);
    expect(error.cause).toBeUndefined();
  });
});

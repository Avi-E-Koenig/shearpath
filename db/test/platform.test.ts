// The platform's database behaviour against PostgreSQL 18 (architecture.md §6, §7): the unit of
// work, idempotency keys, the outbox and its publisher. They live here, not in packages/platform,
// because these tests need @shearpath/db, which itself depends on platform.
import {
  type CommandTarget,
  DomainRefusal,
  idempotent,
  IdempotencyKeyReused,
  inUnitOfWork,
  moveSession,
  numberOutbox,
  openSession,
  OUTBOX_PUBLISHER_LOCK,
  recordEvent,
  resolveSession,
  scopeToWorkspace,
  SerializationRetriesExhausted,
  TransactionClosed,
  type Database,
  json,
  sql,
  type WorkspaceId,
  type WorkspaceTx,
} from '@shearpath/platform';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { databaseConfig, gate, psql, scratchDatabases } from '../src/index.ts';

const scratch = scratchDatabases();
afterAll(() => scratch.cleanUp());

let db: string;
let app: Database;
beforeAll(async () => {
  db = await scratch.migrated();
  app = await scratch.pool(db, 'shearpath_app');
});

/** Resolves every arrival once `n` callers have arrived: makes concurrent transactions overlap. */
function barrier(n: number) {
  const { open, opened } = gate();
  let arrived = 0;
  return () => {
    if (++arrived === n) open();
    return opened;
  };
}

const count = async (query: string, database = db) => Number((await psql(database, query)).trim());

const probe = { type: 'ProbeRecorded', schemaVersion: 1, payload: { probe: true }, topics: [] };

describe('the unit of work (ADR 0011)', () => {
  /** Two commands that each read the key table, then add a key: a write skew SERIALIZABLE refuses. */
  function skewedCommand(arrive: () => Promise<void>, attempts: { n: number }) {
    return async (tx: WorkspaceTx) => {
      attempts.n++;
      const [row] = await tx.query<{ keys: number }>(sql`select count(*)::int as keys from platform.idempotency_key`);
      if (attempts.n <= 2) await arrive(); // only the first attempts overlap
      await tx.query(sql`
        insert into platform.idempotency_key (key, request_hash, outcome, response)
        values (${`k-${attempts.n}`}, 'h', 'done', ${json({ sawKeys: row!.keys })}::jsonb)
      `);
    };
  }

  it('retries a serialization failure, so both conflicting commands commit', async () => {
    const workspace = await scratch.workspace(db);
    const arrive = barrier(2);
    const attempts = { n: 0 };
    const command = skewedCommand(arrive, attempts);
    await Promise.all([inUnitOfWork(app, workspace, command), inUnitOfWork(app, workspace, command)]);
    expect(attempts.n).toBe(3);
    expect(await count(`SELECT count(*) FROM platform.idempotency_key WHERE workspace_id = '${workspace}'`)).toBe(2);
  });

  it('gives up after the policy allows no more attempts', async () => {
    const workspace = await scratch.workspace(db);
    const arrive = barrier(2);
    const command = skewedCommand(arrive, { n: 0 });
    const once = { attempts: 1, baseDelayMs: 1 };
    const results = await Promise.allSettled([
      inUnitOfWork(app, workspace, command, once),
      inUnitOfWork(app, workspace, command, once),
    ]);
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(SerializationRetriesExhausted);
  });

  it('commits nothing when the work fails', async () => {
    const workspace = await scratch.workspace(db);
    const failing = inUnitOfWork(app, workspace, async (tx) => {
      await recordEvent(tx, probe);
      throw new Error('handler bug');
    });
    await expect(failing).rejects.toThrow('handler bug');
    expect(await count(`SELECT count(*) FROM platform.outbox_event WHERE workspace_id = '${workspace}'`)).toBe(0);
  });

  it('refuses a statement from a handler branch that outlives its transaction', async () => {
    const workspace = await scratch.workspace(db);
    // One connection, so the stray statement would otherwise run inside the next command's transaction.
    const single = await scratch.pool(db, 'shearpath_app', 1);
    const branchDone = gate();
    let stray: unknown;
    const command = inUnitOfWork(single, workspace, async (tx) => {
      const lingering = (async () => {
        await sleep(100);
        await recordEvent(tx, probe).catch((error: unknown) => (stray = error));
        branchDone.open();
      })();
      void lingering;
      throw new Error('the other branch failed');
    });
    await expect(command).rejects.toThrow('the other branch failed');
    // The next command takes the same connection while the stray branch is about to write.
    await inUnitOfWork(single, workspace, async (tx) => {
      await branchDone.opened;
      await recordEvent(tx, probe);
    });
    expect(stray).toBeInstanceOf(TransactionClosed);
    expect(await count(`SELECT count(*) FROM platform.outbox_event WHERE workspace_id = '${workspace}'`)).toBe(1);
  });

  it('commits no part of a command whose connection is lost, even when the handler carries on (#90)', async () => {
    const workspace = await scratch.workspace(db);
    const admin = await scratch.pool(db, 'postgres', 1);
    let later: unknown;
    const command = inUnitOfWork(app, workspace, async (tx) => {
      const [{ pid }] = (await tx.query<{ pid: number }>(sql`select pg_backend_pid() as pid`)) as [{ pid: number }];
      await recordEvent(tx, probe);
      await admin.query(sql`select pg_terminate_backend(${pid})`);
      // Other work on the pool meanwhile, so a reconnected session could take the next statement.
      await app.query(sql`select 1`);
      // A handler that swallows the failure and carries on (postgres.js #1248 committed this part).
      await recordEvent(tx, probe).catch((error: unknown) => (later = error));
    });
    await expect(command).rejects.toThrow();
    expect(later).toBeInstanceOf(Error);
    expect(await count(`SELECT count(*) FROM platform.outbox_event WHERE workspace_id = '${workspace}'`)).toBe(0);
    // The broken connection was dropped, and the pool serves the next command.
    await inUnitOfWork(app, workspace, (tx) => recordEvent(tx, probe));
    expect(await count(`SELECT count(*) FROM platform.outbox_event WHERE workspace_id = '${workspace}'`)).toBe(1);
  });
});

describe('idempotency keys (ADR 0012, D9, D10)', () => {
  const target = (key: string): CommandTarget => ({
    key,
    method: 'POST',
    route: '/api/v1/inventory/lots',
    params: {},
  });

  /** A command that records one event per run and answers with the number of runs so far. */
  function counted(arrive?: () => Promise<void>) {
    let runs = 0;
    return async (tx: WorkspaceTx, command: { sheets: number }) => {
      runs++;
      await arrive?.();
      await recordEvent(tx, { ...probe, payload: command });
      return { run: runs, sheets: command.sheets };
    };
  }

  const events = (workspace: WorkspaceId) =>
    count(`SELECT count(*) FROM platform.outbox_event WHERE workspace_id = '${workspace}'`);

  it('runs a command once per key, and returns the stored response to a repeat', async () => {
    const workspace = await scratch.workspace(db);
    const work = counted();
    const send = (command: { sheets: number }) =>
      inUnitOfWork(app, workspace, (tx) => idempotent(tx, target('k1'), command, work));

    const first = await send({ sheets: 10 });
    expect(first).toEqual({ ok: true, value: { run: 1, sheets: 10 } });
    expect(await send({ sheets: 10 })).toEqual(first);
    expect(await events(workspace)).toBe(1);
  });

  it('refuses the same key with a different request, whatever the key order', async () => {
    const workspace = await scratch.workspace(db);
    const work = counted();
    const send = (command: Record<string, number>) =>
      inUnitOfWork(app, workspace, (tx) => idempotent(tx, target('k2'), command as { sheets: number }, work));

    await send({ sheets: 10, width: 2 });
    await expect(send({ width: 2, sheets: 10 })).resolves.toMatchObject({ ok: true });
    await expect(send({ sheets: 11, width: 2 })).rejects.toThrow(IdempotencyKeyReused);
  });

  it('stores a refusal with its key and nothing else, and returns it to a repeat', async () => {
    const workspace = await scratch.workspace(db);
    let runs = 0;
    const refuse = async (tx: WorkspaceTx) => {
      runs++;
      await recordEvent(tx, probe); // rolled back with the savepoint
      throw new DomainRefusal({ status: 409, code: 'insufficient-free-stock', detail: 'only 1 sheet is free' });
    };
    const send = () => inUnitOfWork(app, workspace, (tx) => idempotent(tx, target('k3'), { sheets: 2 }, refuse));

    const refused = { ok: false, refusal: { status: 409, code: 'insufficient-free-stock', detail: 'only 1 sheet is free' } };
    expect(await send()).toEqual(refused);
    expect(await send()).toEqual(refused);
    expect(runs).toBe(1);
    expect(await events(workspace)).toBe(0);
    expect(await count(`SELECT count(*) FROM platform.idempotency_key WHERE workspace_id = '${workspace}'`)).toBe(1);
  });

  it('runs racing duplicates once: the loser retries and gets the stored response', async () => {
    const workspace = await scratch.workspace(db);
    const work = counted(barrier(2));
    const send = () => inUnitOfWork(app, workspace, (tx) => idempotent(tx, target('k4'), { sheets: 2 }, work));

    const [a, b] = await Promise.all([send(), send()]);
    expect(a).toEqual(b);
    expect(await events(workspace)).toBe(1);
  });

  it('stores and replays a command that answers with nothing', async () => {
    const workspace = await scratch.workspace(db);
    let runs = 0;
    const silent = async (tx: WorkspaceTx) => {
      runs++;
      await recordEvent(tx, probe);
    };
    const send = () => inUnitOfWork(app, workspace, (tx) => idempotent(tx, target('k-void'), {}, silent));
    expect(await send()).toEqual({ ok: true, value: undefined });
    expect(await send()).toEqual({ ok: true, value: null });
    expect(runs).toBe(1);
  });

  it('keeps keys per workspace', async () => {
    const [one, two] = [await scratch.workspace(db), await scratch.workspace(db)];
    const work = counted();
    const send = (workspace: WorkspaceId) =>
      inUnitOfWork(app, workspace, (tx) => idempotent(tx, target('shared-key'), { sheets: 1 }, work));
    await send(one);
    await send(two);
    expect([await events(one), await events(two)]).toEqual([1, 1]);
  });
});

describe('the outbox and its publisher (ADR 0006, ADR 0020)', () => {
  // Numbering spans every workspace, so these tests get a database of their own.
  let outboxDb: string;
  let appPool: Database;
  let eventsPool: Database;
  let admin: Database;
  beforeAll(async () => {
    outboxDb = await scratch.migrated();
    appPool = await scratch.pool(outboxDb, 'shearpath_app');
    eventsPool = await scratch.pool(outboxDb, 'shearpath_events');
    admin = await scratch.pool(outboxDb, 'postgres');
  });

  const record = (workspace: WorkspaceId, n = 1) =>
    inUnitOfWork(appPool, workspace, async (tx) => {
      for (let i = 0; i < n; i++) await recordEvent(tx, probe);
    });
  const numbering = () =>
    admin.query<{ id: string; seq: string | null }>(sql`
      select id::text, publication_seq::text as seq from platform.outbox_event order by outbox_event.id
    `);
  const reset = () => admin.query(sql`truncate platform.outbox_event`);

  it('lets shearpath_app write events and read back only its workspace’s, and shearpath_events change nothing but the number', async () => {
    const workspace = await scratch.workspace(outboxDb);
    const elsewhere = await scratch.workspace(outboxDb);
    await record(workspace);
    await record(elsewhere);
    // No workspace: nothing (forced row-level security). In one: its own events alone, for replay (ADR 0013).
    await expect(appPool.query(sql`select id from platform.outbox_event`)).resolves.toEqual([]);
    const own = await inUnitOfWork(appPool, workspace, (tx) => tx.query<{ workspace_id: string }>(sql`select workspace_id from platform.outbox_event`));
    expect(new Set(own.map((row) => row.workspace_id))).toEqual(new Set([workspace]));
    await expect(appPool.query(sql`update platform.outbox_event set payload = '{}'`)).rejects.toThrow(/permission denied/);
    await expect(eventsPool.query(sql`update platform.outbox_event set payload = '{}'`)).rejects.toThrow(/permission denied/);
    await expect(eventsPool.query(sql`select id from platform.workspace`)).rejects.toThrow(/permission denied/);
    await expect(eventsPool.query(sql`select count(*)::int as n from platform.outbox_event`)).resolves.toEqual([
      { n: expect.any(Number) },
    ]);
  });

  it('lets shearpath_events move only its checkpoint, and nobody else change it', async () => {
    await expect(eventsPool.query(sql`update platform.consumer_checkpoint set publication_seq = publication_seq where consumer = 'live-delivery'`)).resolves.toEqual([]);
    await expect(eventsPool.query(sql`update platform.consumer_checkpoint set consumer = 'other'`)).rejects.toThrow(/permission denied/);
    await expect(eventsPool.query(sql`insert into platform.consumer_checkpoint (consumer) values ('other')`)).rejects.toThrow(/permission denied/);
    await expect(eventsPool.query(sql`delete from platform.consumer_checkpoint`)).rejects.toThrow(/permission denied/);
    await expect(appPool.query(sql`select * from platform.consumer_checkpoint`)).rejects.toThrow(/permission denied/);
    await expect(eventsPool.query(sql`update platform.outbox_event set topics = '{}'`)).rejects.toThrow(/permission denied/);
  });

  it('keeps row-level security forced on the outbox after the topics backfill', async () => {
    expect(await count(`SELECT relforcerowsecurity::int FROM pg_class WHERE oid = 'platform.outbox_event'::regclass`, outboxDb)).toBe(1);
  });

  it('stores each event’s topics as the command recorded them', async () => {
    const workspace = await scratch.workspace(outboxDb);
    await inUnitOfWork(appPool, workspace, (tx) => recordEvent(tx, { ...probe, topics: ['stock', 'job:x'] }));
    const [row] = await admin.query<{ topics: string[] }>(sql`select topics from platform.outbox_event order by id desc limit 1`);
    expect(row!.topics).toEqual(['stock', 'job:x']);
  });

  it('numbers events from every workspace in one sequence', async () => {
    await reset();
    const [one, two] = [await scratch.workspace(outboxDb), await scratch.workspace(outboxDb)];
    await record(one, 2);
    await record(two, 1);
    expect(await numberOutbox(eventsPool)).toEqual({ skipped: false, numbered: 3 });
    expect((await numbering()).map((row) => row.seq)).toEqual(['1', '2', '3']);
  });

  it('numbers an event that commits after a later-numbered one, instead of skipping it', async () => {
    await reset();
    const workspace = await scratch.workspace(outboxDb);
    // A holds the lower id but commits last.
    const { open, opened } = gate();
    const recorded = gate();
    const slow = appPool.transaction('read committed', async (tx) => {
      await recordEvent(await scopeToWorkspace(tx, workspace), probe);
      recorded.open();
      await opened;
    });
    await recorded.opened;
    await record(workspace);
    expect(await numberOutbox(eventsPool)).toEqual({ skipped: false, numbered: 1 });

    open();
    await slow;
    expect(await numberOutbox(eventsPool)).toEqual({ skipped: false, numbered: 1 });
    const [late, early] = await numbering();
    expect(Number(late!.id)).toBeLessThan(Number(early!.id));
    expect([early!.seq, late!.seq]).toEqual(['1', '2']);
  });

  it('runs one publisher at a time: another one holding the lock makes a pass a no-op', async () => {
    await reset();
    await record(await scratch.workspace(outboxDb));
    const { open, opened } = gate();
    const locked = gate();
    const holder = admin.transaction('read committed', async (tx) => {
      await tx.query(sql`select pg_advisory_xact_lock(${OUTBOX_PUBLISHER_LOCK})`);
      locked.open();
      await opened;
    });
    await locked.opened;
    expect(await numberOutbox(eventsPool)).toEqual({ skipped: true });
    open();
    await holder;
    expect(await numberOutbox(eventsPool)).toEqual({ skipped: false, numbered: 1 });
  });

  it('gives every event exactly one publication_seq when a publisher is killed mid-batch and restarted', async () => {
    await reset();
    await record(await scratch.workspace(outboxDb), 10);
    const ids = (await numbering()).map((row) => row.id);

    // Lock one row in the middle, so the publisher's update stops there with part of its batch done.
    const { open, opened } = gate();
    const locked = gate();
    const blocker = admin.transaction('read committed', async (tx) => {
      await tx.query(sql`select 1 from platform.outbox_event where id = ${ids[5]!} for update`);
      locked.open();
      await opened;
    });
    await locked.opened;

    // The publisher runs in a process of its own, killed with SIGKILL as a crash would.
    const publisher = spawn(process.execPath, [fileURLToPath(new URL('./publish-once.ts', import.meta.url))], {
      env: { ...process.env, PUBLISHER_DB: JSON.stringify(await databaseConfig(outboxDb, 'shearpath_events')) },
      stdio: 'ignore',
    });
    const exited = new Promise((resolve) => publisher.once('exit', resolve));
    const waitingPublisher = async () =>
      (
        await admin.query<{ pid: number }>(sql`
          select pid from pg_stat_activity
          where usename = 'shearpath_events' and datname = ${outboxDb} and wait_event_type = 'Lock'
        `)
      )[0]?.pid;
    let pid: number | undefined;
    try {
      await until(async () => (pid = await waitingPublisher()) !== undefined);
      publisher.kill('SIGKILL');
      await exited;
    } finally {
      open();
      await blocker;
    }
    // The server rolls back the dead client's transaction once its backend notices the client is gone.
    await until(async () => (await admin.query(sql`select 1 from pg_stat_activity where pid = ${pid!}`)).length === 0);
    expect((await numbering()).every((row) => row.seq === null)).toBe(true);

    const restarted = await scratch.pool(outboxDb, 'shearpath_events');
    expect(await numberOutbox(restarted)).toEqual({ skipped: false, numbered: 10 });
    const seqs = (await numbering()).map((row) => row.seq);
    expect(seqs).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);
  });
});

/** Polls `condition` every 50 ms for up to 10 s. */
async function until(condition: () => Promise<boolean>) {
  for (let i = 0; i < 200; i++) {
    if (await condition()) return;
    await sleep(50);
  }
  throw new Error('timed out waiting for the database');
}

describe('the demo reset’s grants (ADR 0015, ADR 0020)', () => {
  let solver: Database;
  beforeAll(async () => {
    solver = await scratch.pool(db, 'shearpath_solver');
  });

  it('lets shearpath_app retire only its own workspace, and change nothing else of it', async () => {
    const own = await scratch.workspace(db);
    const other = await scratch.workspace(db);
    // Outside its workspace's transaction the update finds nothing to change (forced row-level security).
    const elsewhere = await inUnitOfWork(app, own, (tx) =>
      tx.query(sql`update platform.workspace set retired_at = now() where id = ${other} returning id`),
    );
    expect(elsewhere).toEqual([]);
    await expect(inUnitOfWork(app, own, (tx) => tx.query(sql`update platform.workspace set name = 'renamed' where id = ${own}`))).rejects.toThrow(
      /permission denied/,
    );
    await expect(inUnitOfWork(app, own, (tx) => tx.query(sql`update platform.workspace set fictional = false where id = ${own}`))).rejects.toThrow(
      /permission denied/,
    );
    await expect(inUnitOfWork(app, own, (tx) => tx.query(sql`delete from platform.workspace where id = ${own}`))).rejects.toThrow(/permission denied/);
    const retired = await inUnitOfWork(app, own, (tx) => tx.query(sql`update platform.workspace set retired_at = now() where id = ${own} returning id`));
    expect(retired).toEqual([{ id: own }]);
    expect(await count(`SELECT count(*) FROM platform.workspace WHERE id = '${other}' AND retired_at IS NULL`)).toBe(1);
  });

  it('lets shearpath_solver see whether each workspace is retired, and nothing else of it', async () => {
    const workspace = await scratch.workspace(db);
    const rows = await solver.query<{ id: string }>(sql`select id from platform.workspace where id = ${workspace} and retired_at is null`);
    expect(rows).toEqual([{ id: workspace }]);
    await expect(solver.query(sql`select name from platform.workspace`)).rejects.toThrow(/permission denied/);
    await expect(solver.query(sql`select fictional from platform.workspace`)).rejects.toThrow(/permission denied/);
    await expect(solver.query(sql`update platform.workspace set retired_at = now()`)).rejects.toThrow(/permission denied/);
  });
});

describe('sessions (ADR 0022, ADR 0020)', () => {
  const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');
  const limits = { maxAgeMs: 12 * 3_600_000 };

  it('stores only the token’s hash, and finds the session again by its token', async () => {
    const workspace = await scratch.workspace(db);
    const token = await openSession(app, { workspaceId: workspace, sharedDevice: true });
    expect(await count(`SELECT count(*) FROM auth.session WHERE token_hash = decode('${hashOf(token)}', 'hex') AND workspace_id = '${workspace}' AND shared_device AND user_id IS NULL`)).toBe(1);
    expect(await resolveSession(app, token, limits)).toEqual({ id: expect.any(String), workspaceId: workspace, userId: null, sharedDevice: true });
    expect(await resolveSession(app, 'B'.repeat(43), limits)).toBeUndefined();
    expect(await resolveSession(app, undefined, limits)).toBeUndefined();
  });

  it('lets shearpath_app reach only the session whose token it presents', async () => {
    const workspace = await scratch.workspace(db);
    const mine = await openSession(app, { workspaceId: workspace, sharedDevice: false });
    await openSession(app, { workspaceId: workspace, sharedDevice: false });
    expect(await app.query(sql`select id from auth.session`)).toEqual([]);
    expect(await app.query(sql`update auth.session set last_used_at = now() returning id`)).toEqual([]);
    const presented = await app.transaction('read committed', async (tx) => {
      await tx.query(sql`select set_config('app.session_token_hash', ${hashOf(mine)}, true)`);
      return tx.query(sql`select workspace_id from auth.session`);
    });
    expect(presented).toEqual([{ workspace_id: workspace }]);
    // It can't write a session under a hash it didn't present, or revoke or delete one.
    await expect(app.query(sql`insert into auth.session (token_hash, workspace_id, shared_device) values (decode(${hashOf('x')}, 'hex'), ${workspace}, false)`)).rejects.toThrow(
      /row-level security/,
    );
    await expect(app.query(sql`update auth.session set revoked_at = now()`)).rejects.toThrow(/permission denied/);
    await expect(app.query(sql`delete from auth.session`)).rejects.toThrow(/permission denied/);
  });

  it('shows shearpath_app no session when the setting is unset, empty or another hash, in any workspace', async () => {
    const one = await scratch.workspace(db);
    const two = await scratch.workspace(db);
    const tokens = [await openSession(app, { workspaceId: one, sharedDevice: false }), await openSession(app, { workspaceId: two, sharedDevice: true })];
    expect(await count(`SELECT count(*) FROM auth.session WHERE workspace_id IN ('${one}', '${two}')`)).toBe(2);
    const seen = (setting: string | undefined, workspace?: WorkspaceId) =>
      app.transaction('read committed', async (tx) => {
        if (setting !== undefined) await tx.query(sql`select set_config('app.session_token_hash', ${setting}, true)`);
        if (workspace) await scopeToWorkspace(tx, workspace);
        return tx.query(sql`select id from auth.session`);
      });
    expect(await seen(undefined)).toEqual([]);
    expect(await seen('')).toEqual([]);
    expect(await seen(hashOf('not a session token'))).toEqual([]);
    // Neither workspace's scope lists its sessions: only the presented token's hash does.
    expect(await seen(undefined, one)).toEqual([]);
    expect(await seen(undefined, two)).toEqual([]);
    for (const token of tokens) expect(await seen(hashOf(token))).toHaveLength(1);
  });

  it('moves a live session to another workspace, and refuses a revoked or expired one', async () => {
    const from = await scratch.workspace(db);
    const to = await scratch.workspace(db);
    const token = await openSession(app, { workspaceId: from, sharedDevice: false });
    await moveSession(app, token, to);
    expect((await resolveSession(app, token, limits))?.workspaceId).toBe(to);
    await psql(db, `UPDATE auth.session SET created_at = now() - interval '2 hours' WHERE token_hash = decode('${hashOf(token)}', 'hex')`);
    expect(await resolveSession(app, token, { maxAgeMs: 3 * 3_600_000 })).toBeDefined();
    expect(await resolveSession(app, token, { maxAgeMs: 3_600_000 })).toBeUndefined();
    await psql(db, `UPDATE auth.session SET revoked_at = now() WHERE token_hash = decode('${hashOf(token)}', 'hex')`);
    expect(await resolveSession(app, token, limits)).toBeUndefined();
  });
});

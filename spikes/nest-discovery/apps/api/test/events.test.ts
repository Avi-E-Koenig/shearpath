import { randomUUID } from 'node:crypto';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { MissingMigrations, recordedRequiredMigrations } from '@spike/migrations';
import { connect, numberOutbox, OUTBOX_PUBLISHER_LOCK, type Sql } from '@spike/platform';
import { loadConfig, requireSetting } from '../src/config.ts';
import { EventsModule } from '../src/events/events.module.ts';
import { REQUIRED_MIGRATIONS } from '../src/startup-check.module.ts';
import { adminUrl, postReservation, seedSheet, useApp } from './harness.ts';

const startEvents = async (required?: string[]): Promise<INestApplicationContext> => {
  let builder = Test.createTestingModule({ imports: [EventsModule] });
  if (required) builder = builder.overrideProvider(REQUIRED_MIGRATIONS).useValue(required);
  // A TestingModule is itself an application context; init() runs the lifecycle hooks.
  return (await builder.compile()).init();
};

async function until<T>(read: () => Promise<T>, done: (value: T) => boolean, ms = 5_000): Promise<T> {
  for (const start = Date.now(); ; ) {
    const value = await read();
    if (done(value) || Date.now() - start > ms) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe('the events worker', () => {
  const ctx = useApp();
  let events: Sql; // as shearpath_events, like the worker
  let workers: INestApplicationContext[] = [];

  beforeAll(() => {
    events = connect(requireSetting(loadConfig().EVENTS_DATABASE_URL, 'EVENTS_DATABASE_URL'));
  });
  afterEach(async () => {
    await Promise.all(workers.map((w) => w.close()));
    workers = [];
  });
  afterAll(() => events.end());

  const seqOf = async (outboxId: string) => {
    const [row] = await ctx.admin<{ seq: string | null }[]>`
      select publication_seq as seq from platform.outbox_event where id = ${outboxId}
    `;
    return row!.seq === null ? null : BigInt(row!.seq);
  };

  // As the superuser: shearpath_app may insert outbox rows but not read them back, even their ids.
  const insertEvent = async (sql: Sql, type = 'Test') => {
    const [row] = await sql<{ id: string }[]>`
      insert into platform.outbox_event (workspace_id, type, payload)
      values (${randomUUID()}, ${type}, '{}') returning id
    `;
    return row!.id;
  };

  it("numbers a reservation's outbox row", async () => {
    workers.push(await startEvents());
    const workspaceId = randomUUID();
    const sheetId = await seedSheet(ctx.admin, workspaceId, 'steel 2mm', 1);
    await postReservation(ctx.app, { workspaceId }, { sheetId, quantity: 1 }).expect(201);

    const [event] = await ctx.admin<{ id: string }[]>`
      select id from platform.outbox_event where workspace_id = ${workspaceId}
    `;
    expect(await until(() => seqOf(event!.id), (seq) => seq !== null)).not.toBeNull();
  });

  it('never numbers while another publisher holds the lock', async () => {
    const id = await insertEvent(ctx.admin);
    await events.begin(async (holder) => {
      await holder`select pg_advisory_xact_lock(${OUTBOX_PUBLISHER_LOCK})`;
      expect(await numberOutbox(events)).toEqual({ skipped: true });
      expect(await seqOf(id)).toBeNull();
    });
    expect(await numberOutbox(events)).toMatchObject({ skipped: false });
    expect(await seqOf(id)).not.toBeNull();
  });

  // The UNIQUE constraint alone would keep numbers distinct; the lock test above is what shows
  // a second publisher stands aside. This one shows two running workers lose no event.
  it('gives each event exactly one number with two workers running', async () => {
    workers.push(await startEvents(), await startEvents());
    const ids = await Promise.all(Array.from({ length: 40 }, () => insertEvent(ctx.admin)));

    const rows = await until(
      () => ctx.admin<{ seq: string | null }[]>`
        select publication_seq as seq from platform.outbox_event where id in ${ctx.admin(ids)}
      `,
      (rs) => rs.every((r) => r.seq !== null),
    );
    const seqs = rows.map((r) => r.seq);
    expect(seqs).not.toContain(null);
    expect(new Set(seqs).size).toBe(ids.length);
  });

  it('numbers a row that commits late after the ones that committed first, never skipping it', async () => {
    const other = connect(adminUrl);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    try {
      let lateId = '';
      // The late transaction takes its id first, then stays open.
      const late = other.begin(async (tx) => {
        lateId = await insertEvent(tx as unknown as Sql, 'Late');
        await held;
      });
      await until(async () => lateId, (id) => id !== '');
      const earlyId = await insertEvent(ctx.admin);
      expect(BigInt(earlyId)).toBeGreaterThan(BigInt(lateId));

      await numberOutbox(events);
      expect(await seqOf(earlyId)).not.toBeNull();
      // Not committed yet, so invisible to everyone, the publisher included.
      expect(await ctx.admin`select 1 from platform.outbox_event where id = ${lateId}`).toHaveLength(0);

      release();
      await late;
      await numberOutbox(events);
      expect(await seqOf(lateId)).toBeGreaterThan((await seqOf(earlyId))!);
    } finally {
      release();
      await other.end();
    }
  });

  describe('startup check', () => {
    it('refuses to start when a required migration is missing', async () => {
      const required = await recordedRequiredMigrations();
      const lateMerged = String(BigInt(required[0]!) + 1n);
      await expect(startEvents([...required, lateMerged])).rejects.toBeInstanceOf(MissingMigrations);
    });

    it('starts when the database has newer migrations than the build requires', async () => {
      const required = await recordedRequiredMigrations();
      workers.push(await startEvents(required.slice(0, -1)));
    });
  });

  it('connects as shearpath_events, which sees no other table', async () => {
    const [row] = await events`select current_user as role`;
    expect(row!.role).toBe('shearpath_events');
    await expect(events`select * from inventory.sheet`).rejects.toThrow(/permission denied/);
  });
});

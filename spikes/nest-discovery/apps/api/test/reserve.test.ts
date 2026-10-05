import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { InsufficientFreeStock, reserve } from '@spike/inventory';
import {
  inUnitOfWork,
  readInWorkspace,
  SerializationRetriesExhausted,
  WorkspaceId,
  type WorkspaceTx,
} from '@spike/platform';
import { seedSheet, useApp } from './harness.ts';

describe('POST /api/v1/inventory/reservations', () => {
  const ctx = useApp();

  function postReservation(workspaceId: string, body: object) {
    return request(ctx.app.getHttpServer())
      .post('/api/v1/inventory/reservations')
      .set('x-workspace-id', workspaceId)
      .send(body);
  }

  async function outboxOf(workspaceId: string) {
    return ctx.admin<{ type: string; payload: { id: string } }[]>`
      select type, payload from platform.outbox_event where workspace_id = ${workspaceId} order by id
    `;
  }

  async function reservedOf(sheetId: string) {
    const [row] = await ctx.admin<{ total: number }[]>`
      select coalesce(sum(quantity), 0)::int as total from inventory.reservation where sheet_id = ${sheetId}
    `;
    return row!.total;
  }

  // Raises a real SQLSTATE 40001 from the server inside the transaction.
  const failSerialization = (tx: WorkspaceTx) =>
    tx`do $$ begin raise exception 'forced' using errcode = 'serialization_failure'; end $$`;

  it('lets exactly one of several racing reservations take the last sheet', async () => {
    const workspaceId = randomUUID();
    const sheetId = await seedSheet(ctx.admin, workspaceId, 'steel 2mm', 1);

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => postReservation(workspaceId, { sheetId, quantity: 1 })),
    );

    expect(responses.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409]);
    expect(await reservedOf(sheetId)).toBe(1);
    expect(await outboxOf(workspaceId)).toHaveLength(1);
  });

  it('retries a serialization failure and then succeeds', async () => {
    const workspaceId = WorkspaceId.parse(randomUUID());
    const sheetId = await seedSheet(ctx.admin, workspaceId, 'steel 2mm', 2);
    let attempts = 0;

    const reservation = await inUnitOfWork(ctx.sql, workspaceId, async (tx) => {
      attempts++;
      if (attempts < 3) await failSerialization(tx);
      return reserve(tx, { sheetId, quantity: 1 });
    });

    expect(attempts).toBe(3);
    expect(reservation.quantity).toBe(1);
    expect(await reservedOf(sheetId)).toBe(1);
  });

  it("rolls back a retried attempt's reservation and event, not just reruns it", async () => {
    const workspaceId = WorkspaceId.parse(randomUUID());
    const sheetId = await seedSheet(ctx.admin, workspaceId, 'steel 2mm', 5);
    let attempts = 0;

    // The first attempt writes its reservation and outbox event, then hits a real 40001.
    const reservation = await inUnitOfWork(ctx.sql, workspaceId, async (tx) => {
      attempts++;
      const made = await reserve(tx, { sheetId, quantity: 1 });
      if (attempts === 1) await failSerialization(tx);
      return made;
    });

    expect(attempts).toBe(2);
    expect(await reservedOf(sheetId)).toBe(1);
    expect(await outboxOf(workspaceId)).toEqual([{ type: 'ReservationMade', payload: reservation }]);
  });

  it('fails with a clear error past the retry limit', async () => {
    const workspaceId = WorkspaceId.parse(randomUUID());
    let attempts = 0;

    const run = inUnitOfWork(
      ctx.sql,
      workspaceId,
      async (tx) => {
        attempts++;
        await failSerialization(tx);
      },
      { attempts: 3, baseDelayMs: 1 },
    );

    await expect(run).rejects.toBeInstanceOf(SerializationRetriesExhausted);
    await expect(run).rejects.toThrow('Gave up after 3 attempts');
    expect(attempts).toBe(3);
  });

  it('writes the outbox row only when the reservation commits', async () => {
    const workspaceId = randomUUID();
    const sheetId = await seedSheet(ctx.admin, workspaceId, 'steel 2mm', 1);

    const ok = await postReservation(workspaceId, { sheetId, quantity: 1 }).expect(201);
    await postReservation(workspaceId, { sheetId, quantity: 1 }).expect(409);
    // A failure after the event was written rolls the event back with everything else.
    const otherSheetId = await seedSheet(ctx.admin, workspaceId, 'steel 3mm', 1);
    await expect(
      inUnitOfWork(ctx.sql, WorkspaceId.parse(workspaceId), async (tx) => {
        await reserve(tx, { sheetId: otherSheetId, quantity: 1 });
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    const events = await outboxOf(workspaceId);
    expect(events).toEqual([{ type: 'ReservationMade', payload: { ...ok.body } }]);
  });

  it("can't see or reserve another workspace's sheet", async () => {
    const owner = randomUUID();
    const sheetId = await seedSheet(ctx.admin, owner, 'steel 2mm', 5);
    await postReservation(owner, { sheetId, quantity: 1 }).expect(201);

    const stranger = WorkspaceId.parse(randomUUID());
    await postReservation(stranger, { sheetId, quantity: 1 }).expect(404);
    expect(await reservedOf(sheetId)).toBe(1);

    // As shearpath_app in the stranger's workspace, the owner's reservation isn't there.
    const seen = await readInWorkspace(ctx.sql, stranger, (tx) => tx`select id from inventory.reservation where sheet_id = ${sheetId}`);
    expect(seen).toHaveLength(0);
  });

  it("doesn't let shearpath_app bypass row-level security", async () => {
    await expect(ctx.sql.begin((tx) => tx`set local row_security = off; select * from inventory.sheet`.simple())).rejects.toThrow(
      /row-level security/,
    );
    await expect(ctx.sql`alter table inventory.sheet no force row level security`).rejects.toThrow(/must be owner/);
  });

  it('refuses an invalid command', async () => {
    await postReservation(randomUUID(), { sheetId: 'nope', quantity: 0 }).expect(400);
  });
});

/**
 * The race with overlapping reads guaranteed, not left to the scheduler. A test-only trigger parks
 * every reservation insert for the barrier's workspaces on an advisory lock the test holds, so each
 * first attempt has read the free stock before any of them writes. Released, the inserts go ahead
 * together; retries pass straight through, since the lock is free by then.
 */
describe('two reservations whose free-stock reads overlap', () => {
  const ctx = useApp();
  const BARRIER = 4_711;

  beforeAll(async () => {
    await ctx.admin.unsafe(`
      create table if not exists public.test_race_barrier (workspace_id uuid primary key);
      create or replace function public.test_race_barrier_wait() returns trigger
        language plpgsql security definer as $$
      begin
        if exists (select 1 from public.test_race_barrier where workspace_id = new.workspace_id) then
          perform pg_advisory_xact_lock_shared(${BARRIER});
        end if;
        return new;
      end $$;
      drop trigger if exists test_race_barrier on inventory.reservation;
      create trigger test_race_barrier before insert on inventory.reservation
        for each row execute function public.test_race_barrier_wait();
    `);
  });

  afterAll(async () => {
    await ctx.admin.unsafe(`
      drop trigger if exists test_race_barrier on inventory.reservation;
      drop function if exists public.test_race_barrier_wait();
      drop table if exists public.test_race_barrier;
    `);
  });

  it('lets exactly one take the last sheet; the other retries and is refused', async () => {
    const workspaceId = WorkspaceId.parse(randomUUID());
    const [sheet] = await ctx.admin<{ id: string }[]>`
      insert into inventory.sheet (workspace_id, material, quantity)
      values (${workspaceId}, 'steel 2mm', 1) returning id
    `;
    const sheetId = sheet!.id;
    await ctx.admin`insert into public.test_race_barrier (workspace_id) values (${workspaceId})`;

    const gate = await ctx.admin.reserve();
    await gate`select pg_advisory_lock(${BARRIER})`;
    let attempts = 0;
    const racers = [1, 2].map(() =>
      inUnitOfWork(ctx.sql, workspaceId, (tx) => {
        attempts++;
        return reserve(tx, { sheetId, quantity: 1 });
      }),
    );
    try {
      // Both first attempts have read the free stock and now wait at their insert.
      for (const start = Date.now(); ; ) {
        const [row] = await ctx.admin<{ waiting: number }[]>`
          select count(*)::int as waiting from pg_locks
          where locktype = 'advisory' and objid = ${BARRIER} and not granted
        `;
        const waiting = row!.waiting;
        if (waiting === 2) break;
        if (Date.now() - start > 5_000) throw new Error(`only ${waiting} of 2 attempts reached the barrier`);
        await new Promise((r) => setTimeout(r, 20));
      }
    } finally {
      await gate`select pg_advisory_unlock(${BARRIER})`;
      gate.release();
    }

    const results = await Promise.allSettled(racers);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const refused = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(refused.reason).toBeInstanceOf(InsufficientFreeStock);
    expect(attempts).toBeGreaterThanOrEqual(3); // the loser saw a conflict and retried
    const [row] = await ctx.admin<{ total: number }[]>`
      select coalesce(sum(quantity), 0)::int as total from inventory.reservation where sheet_id = ${sheetId}
    `;
    expect(row!.total).toBe(1);
  });
});

import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { InsufficientFreeStock, reserve } from '@spike/inventory';
import {
  inUnitOfWork,
  readInWorkspace,
  SerializationRetriesExhausted,
  WorkspaceId,
  type WorkspaceTx,
} from '@spike/platform';
import { postReservation, reservedTotal, seedSheet, useApp, useRaceBarrier } from './harness.ts';

describe('POST /api/v1/inventory/reservations', () => {
  const ctx = useApp();

  const post = (workspaceId: string, body: object) => postReservation(ctx.app, { workspaceId }, body);

  async function outboxOf(workspaceId: string) {
    return ctx.admin<{ type: string; payload: { id: string } }[]>`
      select type, payload from platform.outbox_event where workspace_id = ${workspaceId} order by id
    `;
  }

  const reservedOf = (sheetId: string) => reservedTotal(ctx.admin, sheetId);

  // Raises a real SQLSTATE 40001 from the server inside the transaction.
  const failSerialization = (tx: WorkspaceTx) =>
    tx`do $$ begin raise exception 'forced' using errcode = 'serialization_failure'; end $$`;

  it('lets exactly one of several racing reservations take the last sheet', async () => {
    const workspaceId = randomUUID();
    const sheetId = await seedSheet(ctx.admin, workspaceId, 'steel 2mm', 1);

    const responses = await Promise.all(
      Array.from({ length: 5 }, () => post(workspaceId, { sheetId, quantity: 1 })),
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

    // At least the two forced failures were retried. Concurrent tests (the events workers updating
    // outbox rows, say) can add a real 40001 now and then, which the unit of work retries too.
    expect(attempts).toBeGreaterThanOrEqual(3);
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

    // At least the forced retry; a busy run can add a real 40001, which is retried too.
    expect(attempts).toBeGreaterThanOrEqual(2);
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

    const ok = await post(workspaceId, { sheetId, quantity: 1 }).expect(201);
    await post(workspaceId, { sheetId, quantity: 1 }).expect(409);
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
    await post(owner, { sheetId, quantity: 1 }).expect(201);

    const stranger = WorkspaceId.parse(randomUUID());
    await post(stranger, { sheetId, quantity: 1 }).expect(404);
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
    await post(randomUUID(), { sheetId: 'nope', quantity: 0 }).expect(400);
  });
});

/** The race with overlapping reads guaranteed by the barrier, not left to the scheduler. */
describe('two reservations whose free-stock reads overlap', () => {
  const ctx = useApp();
  const barrier = useRaceBarrier(ctx);

  it('lets exactly one take the last sheet; the other retries and is refused', async () => {
    const workspaceId = WorkspaceId.parse(randomUUID());
    const sheetId = await seedSheet(ctx.admin, workspaceId, 'steel 2mm', 1);
    let attempts = 0;

    const results = await barrier.race(workspaceId, 2, () =>
      [1, 2].map(() =>
        inUnitOfWork(ctx.sql, workspaceId, (tx) => {
          attempts++;
          return reserve(tx, { sheetId, quantity: 1 });
        }),
      ),
    );

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const refused = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(refused.reason).toBeInstanceOf(InsufficientFreeStock);
    expect(attempts).toBeGreaterThanOrEqual(3); // the loser saw a conflict and retried
    expect(await reservedTotal(ctx.admin, sheetId)).toBe(1);
  });
});

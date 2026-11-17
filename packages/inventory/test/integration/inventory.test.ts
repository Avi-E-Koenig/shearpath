import { randomUUID } from 'node:crypto';
import { psql, scratchDatabases } from '@shearpath/db';
import { type Database, DomainRefusal, inUnitOfWork, sql, type WorkspaceTx } from '@shearpath/platform';
import { balances, createLocation, drift, findTransfer, receive, requestTransfer } from '@shearpath/stock-ledger';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cancelReservation, issueAgainstReservation, listLots, recordIntake, reserve } from '../../src/index.ts';

const scratch = scratchDatabases();
afterAll(() => scratch.cleanUp());

let db: string;
let app: Database;
beforeAll(async () => {
  db = await scratch.migrated();
  app = await scratch.pool(db, 'shearpath_app');
});

const sheet = { material: 'aluminium', thicknessMm: 2, widthMm: 1000, lengthMm: 1500 };

/** A workspace with a warehouse rack and a station, and a lot of `sheets` at the rack. */
async function setUp(sheets = 10) {
  const workspace = await scratch.workspace(db);
  const run = <T>(work: (tx: WorkspaceTx) => Promise<T>) => inUnitOfWork(app, workspace, work);
  const { warehouse, guillotine, transit } = await run(async (tx) => ({
    warehouse: await createLocation(tx, { code: 'rack-a1', name: 'Raw warehouse rack A1', type: 'warehouse' }),
    guillotine: await createLocation(tx, { code: 'guillotine-in', name: 'Guillotine input', type: 'station_input' }),
    transit: await createLocation(tx, { code: 'in-transit', name: 'In transit', type: 'in_transit' }),
  }));
  const { lotId } = await run((tx) => recordIntake(tx, { locationId: warehouse, sheets, ...sheet }));
  return { workspace, run, warehouse, guillotine, transit, lotId };
}

const query = async (statement: string) => (await psql(db, statement)).trim();
const refusalOf = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => (error instanceof DomainRefusal ? error.refusal.code : Promise.reject(error)),
  );

describe('intake (Intake, Lot)', () => {
  it('records a lot, posts its opening movement and records IntakeRecorded, in one transaction', async () => {
    const { workspace, run, warehouse, lotId } = await setUp(10);
    const [lot] = await run((tx) => listLots(tx));
    expect(lot).toMatchObject({ id: lotId, locationId: warehouse, onHand: 10, reserved: 0, free: 10, ...sheet });
    expect(await run((tx) => balances(tx, { itemId: lot!.stockItemId }))).toEqual([
      { itemId: lot!.stockItemId, locationId: warehouse, unit: 'sheets', quantity: 10 },
    ]);
    expect(await query(`SELECT type || ' v' || schema_version || ' ' || (payload->>'sheets') FROM platform.outbox_event WHERE workspace_id = '${workspace}'`)).toBe(
      'IntakeRecorded v1 10',
    );
  });

  it('refuses intake anywhere but a warehouse location', async () => {
    const { run, guillotine } = await setUp();
    expect(await refusalOf(run((tx) => recordIntake(tx, { locationId: guillotine, sheets: 1, ...sheet })))).toBe(
      'not-a-warehouse',
    );
  });
});

describe('reservations (ADR 0004, ADR 0011)', () => {
  it('claims sheets without moving them: free drops, the ledger stays as it was', async () => {
    const { run, lotId } = await setUp(10);
    await run((tx) => reserve(tx, { lotId, sheets: 2, cuttingJobId: randomUUID() }));
    const [lot] = await run((tx) => listLots(tx));
    expect(lot).toMatchObject({ onHand: 10, reserved: 2, free: 8 });
    expect((await run((tx) => balances(tx, { itemId: lot!.stockItemId })))[0]!.quantity).toBe(10);
  });

  it('refuses more than the free quantity, and records nothing for the refusal', async () => {
    const { workspace, run, lotId } = await setUp(3);
    await run((tx) => reserve(tx, { lotId, sheets: 2, cuttingJobId: randomUUID() }));
    expect(await refusalOf(run((tx) => reserve(tx, { lotId, sheets: 2, cuttingJobId: randomUUID() })))).toBe(
      'insufficient-free-stock',
    );
    expect(await query(`SELECT count(*) FROM inventory.reservation WHERE workspace_id = '${workspace}'`)).toBe('1');
    expect(await query(`SELECT count(*) FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = 'StockReserved'`)).toBe('1');
  });

  it('two reservations racing for the last sheet: exactly one wins', async () => {
    const { workspace, run, lotId } = await setUp(10);
    await run((tx) => reserve(tx, { lotId, sheets: 9, cuttingJobId: randomUUID() }));

    // Many rounds, so the two commands really do overlap in at least some of them.
    for (let round = 0; round < 10; round++) {
      const race = await Promise.allSettled([
        run((tx) => reserve(tx, { lotId, sheets: 1, cuttingJobId: randomUUID() })),
        run((tx) => reserve(tx, { lotId, sheets: 1, cuttingJobId: randomUUID() })),
      ]);
      const won = race.filter((r) => r.status === 'fulfilled');
      const refused = race.flatMap((r) =>
        r.status === 'rejected' && r.reason instanceof DomainRefusal ? [r.reason.refusal.code] : [],
      );
      expect(won).toHaveLength(1);
      expect(refused).toEqual(['insufficient-free-stock']);

      const [lot] = await run((tx) => listLots(tx));
      expect(lot).toMatchObject({ onHand: 10, reserved: 10, free: 0 });
      // Free the last sheet again for the next round.
      const last = await query(
        `SELECT id FROM inventory.reservation WHERE workspace_id = '${workspace}' AND quantity = 1 AND state = 'active'`,
      );
      await run((tx) => cancelReservation(tx, { reservationId: last }));
    }
  });

  it('keeps the stored reserved total within the lot, even if a command skipped its check', async () => {
    const { workspace, lotId } = await setUp(2);
    const overReserve = inUnitOfWork(app, workspace, (tx) =>
      tx.query(sql`update inventory.lot set reserved = 3 where id = ${lotId}`),
    );
    await expect(overReserve).rejects.toThrow(/lot_check/);
  });

  it('cancels an active reservation, freeing its sheets, and refuses to cancel it twice', async () => {
    const { workspace, run, lotId } = await setUp(10);
    const { reservationId } = await run((tx) => reserve(tx, { lotId, sheets: 4, cuttingJobId: randomUUID() }));
    await run((tx) => cancelReservation(tx, { reservationId }));
    expect((await run((tx) => listLots(tx)))[0]).toMatchObject({ reserved: 0, free: 10 });
    expect(await query(`SELECT state FROM inventory.reservation WHERE id = '${reservationId}'`)).toBe('cancelled');
    expect(await refusalOf(run((tx) => cancelReservation(tx, { reservationId })))).toBe('reservation-not-active');
    expect(
      await query(`SELECT string_agg(type, ',' ORDER BY id) FROM platform.outbox_event WHERE workspace_id = '${workspace}'`),
    ).toBe('IntakeRecorded,StockReserved,ReservationCancelled');
  });

  it('leaves the ledger reconciled after intake, reservations and cancellations', async () => {
    const { run, lotId } = await setUp(5);
    const { reservationId } = await run((tx) => reserve(tx, { lotId, sheets: 5, cuttingJobId: randomUUID() }));
    await run((tx) => cancelReservation(tx, { reservationId }));
    expect(await run((tx) => drift(tx))).toEqual([]);
  });
});

describe('issue against a reservation (architecture.md §4, demo step 4)', () => {
  /** A lot of 10 with `sheets` reserved, and a requested transfer to the guillotine for `move` sheets. */
  async function reserved(sheets = 2, move = sheets) {
    const ctx = await setUp(10);
    const [lot] = await ctx.run((tx) => listLots(tx));
    const { reservationId } = await ctx.run((tx) => reserve(tx, { lotId: ctx.lotId, sheets, cuttingJobId: randomUUID() }));
    const request = () =>
      ctx.run((tx) =>
        requestTransfer(tx, { itemId: lot!.stockItemId, fromLocationId: ctx.warehouse, toLocationId: ctx.guillotine, quantity: move }),
      );
    const { transferId } = await request();
    const at = async () =>
      Object.fromEntries((await ctx.run((tx) => balances(tx, { itemId: lot!.stockItemId }))).map((b) => [b.locationId, b.quantity]));
    return { ...ctx, lot: lot!, reservationId, transferId, request, at };
  }

  it('dispatches the reserved sheets and marks the reservation issued, in one unit of work', async () => {
    const { workspace, run, reservationId, transferId, at, warehouse, transit, guillotine } = await reserved(2);
    await run((tx) => issueAgainstReservation(tx, { reservationId, transferId }));

    expect(await query(`SELECT state || ' ' || transfer_id FROM inventory.reservation WHERE id = '${reservationId}'`)).toBe(
      `issued ${transferId}`,
    );
    // The balance table after "4. Dispatch (issue)": warehouse 8, 2 in transit, free 8.
    expect((await run((tx) => listLots(tx)))[0]).toMatchObject({ onHand: 8, reserved: 0, free: 8 });
    expect(await at()).toEqual({ [warehouse]: 8, [transit]: 2 });
    expect((await run((tx) => findTransfer(tx, transferId)))!.state).toBe('in_transit');
    expect(
      await query(`SELECT string_agg(type, ',' ORDER BY id) FROM platform.outbox_event WHERE workspace_id = '${workspace}'`),
    ).toBe('IntakeRecorded,StockReserved,TransferDispatched,StockIssued');

    // "4. Receive at guillotine": the station holds the 2 sheets; free stays 8.
    await run((tx) => receive(tx, { transferId, quantity: 2 }));
    expect(await at()).toEqual({ [warehouse]: 8, [guillotine]: 2 });
    expect((await run((tx) => listLots(tx)))[0]).toMatchObject({ onHand: 8, free: 8 });
    expect(await run((tx) => drift(tx))).toEqual([]);
  });

  it("refuses a transfer that doesn't carry exactly the reservation, and changes nothing", async () => {
    const { run, reservationId, transferId, at, warehouse } = await reserved(2, 3);
    expect(await refusalOf(run((tx) => issueAgainstReservation(tx, { reservationId, transferId })))).toBe(
      'transfer-does-not-match-reservation',
    );
    expect(await query(`SELECT state FROM inventory.reservation WHERE id = '${reservationId}'`)).toBe('active');
    expect(await at()).toEqual({ [warehouse]: 10 });
  });

  it('issues a reservation once: a second issue is refused', async () => {
    const { run, reservationId, transferId, request } = await reserved(2);
    await run((tx) => issueAgainstReservation(tx, { reservationId, transferId }));
    const { transferId: another } = await request();
    expect(await refusalOf(run((tx) => issueAgainstReservation(tx, { reservationId, transferId: another })))).toBe(
      'reservation-not-active',
    );
  });

  it('an issue racing a cancellation of the same reservation: exactly one wins', async () => {
    const { run, lotId, lot, warehouse, guillotine } = await reserved(1);
    const outcomes: string[] = [];
    for (let round = 0; round < 8; round++) {
      const { reservationId } = await run((tx) => reserve(tx, { lotId, sheets: 1, cuttingJobId: randomUUID() }));
      const { transferId } = await run((tx) =>
        requestTransfer(tx, { itemId: lot.stockItemId, fromLocationId: warehouse, toLocationId: guillotine, quantity: 1 }),
      );
      const [issued, cancelled] = await Promise.allSettled([
        run((tx) => issueAgainstReservation(tx, { reservationId, transferId })),
        run((tx) => cancelReservation(tx, { reservationId })),
      ]);
      const won = [issued, cancelled].filter((r) => r.status === 'fulfilled');
      const lost = [issued, cancelled].flatMap((r) => (r.status === 'rejected' ? [(r.reason as DomainRefusal).refusal.code] : []));
      expect(won).toHaveLength(1);
      expect(lost).toEqual(['reservation-not-active']);
      outcomes.push(issued.status === 'fulfilled' ? 'issued' : 'cancelled');

      const state = await query(`SELECT state FROM inventory.reservation WHERE id = '${reservationId}'`);
      expect(state).toBe(outcomes.at(-1));
      // The transfer moved only if the issue won.
      expect((await run((tx) => findTransfer(tx, transferId)))!.state).toBe(state === 'issued' ? 'in_transit' : 'requested');
    }
    // Whatever the mix of winners, the lot and the ledger agree.
    const issuedCount = outcomes.filter((o) => o === 'issued').length;
    const [after] = await run((tx) => listLots(tx));
    expect(after).toMatchObject({ onHand: 10 - issuedCount, reserved: 1 });
    expect(await run((tx) => drift(tx))).toEqual([]);
  });
});

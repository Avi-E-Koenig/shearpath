import { psql, scratchDatabases } from '@shearpath/db';
import { type Database, DomainRefusal, inUnitOfWork, scopeToWorkspace, type WorkspaceTx } from '@shearpath/platform';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  balances,
  createLocation,
  createStockItem,
  dispatch,
  drift,
  findTransfer,
  post,
  receive,
  requestTransfer,
} from '../../src/index.ts';

const scratch = scratchDatabases();
afterAll(() => scratch.cleanUp());

let db: string;
let app: Database;
beforeAll(async () => {
  db = await scratch.migrated();
  app = await scratch.pool(db, 'shearpath_app');
});

/** A workspace with a source, in transit and a destination, and `stock` pieces at the source. */
async function setUp(stock = 10, { owner = 'production' as 'production' | 'inventory' } = {}) {
  const workspace = await scratch.workspace(db);
  const run = <T>(work: (tx: WorkspaceTx) => Promise<T>) => inUnitOfWork(app, workspace, work);
  const ids = await run(async (tx) => ({
    source: await createLocation(tx, { code: 'guillotine-out', name: 'Guillotine output', type: 'station_output' }),
    transit: await createLocation(tx, { code: 'in-transit', name: 'In transit', type: 'in_transit' }),
    target: await createLocation(tx, { code: 'folding-in', name: 'Folding input', type: 'station_input' }),
    item: await createStockItem(tx, 'pieces', owner),
  }));
  await run((tx) => post(tx, 'produce', [{ itemId: ids.item, locationId: ids.source, quantity: stock }]));
  const request = (quantity: number) =>
    run((tx) => requestTransfer(tx, { itemId: ids.item, fromLocationId: ids.source, toLocationId: ids.target, quantity }));
  const at = async () => {
    const held = Object.fromEntries((await run((tx) => balances(tx, { itemId: ids.item }))).map((b) => [b.locationId, b.quantity]));
    return { source: held[ids.source] ?? 0, transit: held[ids.transit] ?? 0, target: held[ids.target] ?? 0 };
  };
  return { workspace, run, request, at, ...ids };
}

const refusalOf = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => (error instanceof DomainRefusal ? error.refusal.code : Promise.reject(error)),
  );

describe('two-sided transfers (ADR 0003)', () => {
  it('moves stock source → in transit on dispatch, then on to the destination on receipt; the total never changes', async () => {
    const { run, request, at, workspace } = await setUp(10);
    const { transferId } = await request(8);
    expect(await at()).toEqual({ source: 10, transit: 0, target: 0 });

    await run((tx) => dispatch(tx, { transferId }));
    expect(await at()).toEqual({ source: 2, transit: 8, target: 0 });

    expect(await run((tx) => receive(tx, { transferId, quantity: 8 }))).toEqual({ state: 'arrived', receivedQuantity: 8 });
    expect(await at()).toEqual({ source: 2, transit: 0, target: 8 });
    expect(await run((tx) => drift(tx))).toEqual([]);

    // Both movements trace to the transfer, and each confirmation recorded its event.
    expect(await psql(db, `SELECT count(*) FROM ledger.stock_txn WHERE transfer_id = '${transferId}'`)).toMatch(/^2/);
    expect(
      (await psql(db, `SELECT string_agg(type, ',' ORDER BY id) FROM platform.outbox_event WHERE workspace_id = '${workspace}'`)).trim(),
    ).toBe('TransferDispatched,TransferReceived');
  });

  it('accepts a short receipt: the confirmed part arrives, the rest stays visibly in transit', async () => {
    const { run, request, at } = await setUp(10);
    const { transferId } = await request(10);
    await run((tx) => dispatch(tx, { transferId }));

    expect(await run((tx) => receive(tx, { transferId, quantity: 6 }))).toEqual({ state: 'partially_arrived', receivedQuantity: 6 });
    expect(await at()).toEqual({ source: 0, transit: 4, target: 6 });
    expect(await refusalOf(run((tx) => receive(tx, { transferId, quantity: 5 })))).toBe('receipt-exceeds-transit');
    expect(await run((tx) => receive(tx, { transferId, quantity: 4 }))).toEqual({ state: 'arrived', receivedQuantity: 10 });
    expect(await refusalOf(run((tx) => receive(tx, { transferId, quantity: 1 })))).toBe('receipt-exceeds-transit');
    expect(await at()).toEqual({ source: 0, transit: 0, target: 10 });
  });

  it('refuses a receipt before dispatch, a second dispatch, and a dispatch the source cannot cover', async () => {
    const { run, request } = await setUp(3);
    const { transferId } = await request(3);
    expect(await refusalOf(run((tx) => receive(tx, { transferId, quantity: 1 })))).toBe('transfer-not-dispatched');
    await run((tx) => dispatch(tx, { transferId }));
    expect(await refusalOf(run((tx) => dispatch(tx, { transferId })))).toBe('transfer-already-dispatched');

    const { transferId: tooMuch } = await request(1);
    expect(await refusalOf(run((tx) => dispatch(tx, { transferId: tooMuch })))).toBe('insufficient-stock');
  });

  it('two dispatch confirmations racing: exactly one moves the stock', async () => {
    const { run, request, at } = await setUp(10);
    for (let round = 0; round < 5; round++) {
      const { transferId } = await request(1);
      const race = await Promise.allSettled([run((tx) => dispatch(tx, { transferId })), run((tx) => dispatch(tx, { transferId }))]);
      expect(race.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(race.flatMap((r) => (r.status === 'rejected' ? [(r.reason as DomainRefusal).refusal.code] : []))).toEqual([
        'transfer-already-dispatched',
      ]);
    }
    expect(await at()).toEqual({ source: 5, transit: 5, target: 0 });
  });

  it('two receipt confirmations of the whole transfer racing: exactly one is accepted', async () => {
    const { run, request, at } = await setUp(10);
    for (let round = 0; round < 5; round++) {
      const { transferId } = await request(2);
      await run((tx) => dispatch(tx, { transferId }));
      const race = await Promise.allSettled([
        run((tx) => receive(tx, { transferId, quantity: 2 })),
        run((tx) => receive(tx, { transferId, quantity: 2 })),
      ]);
      expect(race.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(race.flatMap((r) => (r.status === 'rejected' ? [(r.reason as DomainRefusal).refusal.code] : []))).toEqual([
        'receipt-exceeds-transit',
      ]);
      expect((await run((tx) => findTransfer(tx, transferId)))!.receivedQuantity).toBe(2);
    }
    expect(await at()).toEqual({ source: 0, transit: 0, target: 10 });
    expect(await run((tx) => drift(tx))).toEqual([]);
  });

  it('lets only one confirmation per side through even at READ COMMITTED: the updates are conditional (Two-Sided Transfer)', async () => {
    // SERIALIZABLE already refuses the second of two racing confirmations; this checks the second
    // line on its own, with nothing but the conditional update to stop a double move.
    const { workspace, request, at } = await setUp(10);
    const readCommitted = <T>(work: (tx: WorkspaceTx) => Promise<T>) =>
      app.transaction('read committed', async (tx) => work(await scopeToWorkspace(tx, workspace)));
    const codes = (results: PromiseSettledResult<unknown>[]) =>
      results.flatMap((r) => (r.status === 'rejected' ? [(r.reason as DomainRefusal).refusal?.code ?? String(r.reason)] : []));

    const { transferId } = await request(4);
    const dispatches = await Promise.allSettled([
      readCommitted((tx) => dispatch(tx, { transferId })),
      readCommitted((tx) => dispatch(tx, { transferId })),
    ]);
    expect(codes(dispatches)).toEqual(['transfer-already-dispatched']);

    const receipts = await Promise.allSettled([
      readCommitted((tx) => receive(tx, { transferId, quantity: 4 })),
      readCommitted((tx) => receive(tx, { transferId, quantity: 4 })),
    ]);
    expect(codes(receipts)).toEqual(['receipt-conflict']);
    expect(await at()).toEqual({ source: 6, transit: 0, target: 4 });
  });

  it("refuses to dispatch Inventory's raw material: it leaves only through an issue", async () => {
    const { run, request } = await setUp(5, { owner: 'inventory' });
    const { transferId } = await request(2);
    expect(await refusalOf(run((tx) => dispatch(tx, { transferId })))).toBe('issue-through-inventory');
  });

  it('refuses a transfer to the location it starts from, and one in a plant without an in-transit location', async () => {
    const { run, item, source } = await setUp(5);
    expect(
      await refusalOf(run((tx) => requestTransfer(tx, { itemId: item, fromLocationId: source, toLocationId: source, quantity: 1 }))),
    ).toBe('same-location');

    const workspace = await scratch.workspace(db);
    const bare = <T>(work: (tx: WorkspaceTx) => Promise<T>) => inUnitOfWork(app, workspace, work);
    const ids = await bare(async (tx) => ({
      a: await createLocation(tx, { code: 'a', name: 'A', type: 'station_output' }),
      b: await createLocation(tx, { code: 'b', name: 'B', type: 'station_input' }),
      item: await createStockItem(tx, 'pieces', 'production'),
    }));
    expect(
      await refusalOf(bare((tx) => requestTransfer(tx, { itemId: ids.item, fromLocationId: ids.a, toLocationId: ids.b, quantity: 1 }))),
    ).toBe('no-transit-location');
  });
});

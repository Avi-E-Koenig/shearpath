import { psql, scratchDatabases } from '@shearpath/db';
import { type Database, inUnitOfWork, sql, type WorkspaceTx } from '@shearpath/platform';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { balances, createLocation, createStockItem, drift, heldAt, InvalidPosting, NegativeBalance, post } from '../../src/index.ts';

const scratch = scratchDatabases();
afterAll(() => scratch.cleanUp());

let db: string;
let app: Database;
beforeAll(async () => {
  db = await scratch.migrated();
  app = await scratch.pool(db, 'shearpath_app');
});

/** A workspace with a warehouse and a station input, and one item counted in sheets. */
async function setUp() {
  const workspace = await scratch.workspace(db);
  const run = <T>(work: (tx: WorkspaceTx) => Promise<T>) => inUnitOfWork(app, workspace, work);
  const ids = await run(async (tx) => ({
    warehouse: await createLocation(tx, { code: 'rack-a1', name: 'Raw warehouse rack A1', type: 'warehouse' }),
    guillotine: await createLocation(tx, { code: 'guillotine-in', name: 'Guillotine input', type: 'station_input' }),
    sheets: await createStockItem(tx, 'sheets', 'production'),
  }));
  return { workspace, run, ...ids };
}

const count = async (query: string) => Number((await psql(db, query)).trim());

describe('the stock ledger (ADR 0002)', () => {
  it('posts lines and moves the balances with them, in one transaction', async () => {
    const { run, warehouse, guillotine, sheets } = await setUp();
    await run((tx) => post(tx, 'opening', [{ itemId: sheets, locationId: warehouse, quantity: 10 }]));
    await run((tx) =>
      post(tx, 'transfer', [
        { itemId: sheets, locationId: warehouse, quantity: -2 },
        { itemId: sheets, locationId: guillotine, quantity: 2 },
      ]),
    );
    expect(await run((tx) => balances(tx, { itemId: sheets }))).toEqual(
      [
        { itemId: sheets, locationId: warehouse, unit: 'sheets', quantity: 8 },
        { itemId: sheets, locationId: guillotine, unit: 'sheets', quantity: 2 },
      ].sort((a, b) => a.locationId.localeCompare(b.locationId)),
    );
    expect(await run((tx) => drift(tx))).toEqual([]);
  });

  it('tells where several items are, with location codes, in one read; an item held nowhere has no places', async () => {
    const { run, warehouse, guillotine, sheets } = await setUp();
    const [parts, none] = await run(async (tx) => [await createStockItem(tx, 'pieces', 'production'), await createStockItem(tx, 'pieces', 'production')]);
    await run((tx) =>
      post(tx, 'opening', [
        { itemId: sheets, locationId: warehouse, quantity: 10 },
        { itemId: parts!, locationId: guillotine, quantity: 4 },
      ]),
    );
    const held = await run((tx) => heldAt(tx, [sheets, parts!, none!]));
    expect(Object.fromEntries(held)).toEqual({
      [sheets]: [{ locationId: warehouse, code: 'rack-a1', quantity: 10 }],
      [parts!]: [{ locationId: guillotine, code: 'guillotine-in', quantity: 4 }],
      [none!]: [],
    });
  });

  it('refuses to take a balance below zero, and commits none of the posting', async () => {
    const { workspace, run, warehouse, guillotine, sheets } = await setUp();
    await run((tx) => post(tx, 'opening', [{ itemId: sheets, locationId: warehouse, quantity: 1 }]));
    const overdraw = run((tx) =>
      post(tx, 'transfer', [
        { itemId: sheets, locationId: guillotine, quantity: 2 },
        { itemId: sheets, locationId: warehouse, quantity: -2 },
      ]),
    );
    await expect(overdraw).rejects.toThrow(NegativeBalance);
    expect(await count(`SELECT count(*) FROM ledger.stock_line WHERE workspace_id = '${workspace}'`)).toBe(1);
    expect(await run((tx) => balances(tx))).toEqual([{ itemId: sheets, locationId: warehouse, unit: 'sheets', quantity: 1 }]);
  });

  it('refuses a malformed posting before touching the database', async () => {
    const { run, warehouse, sheets } = await setUp();
    await expect(run((tx) => post(tx, 'opening', [{ itemId: sheets, locationId: warehouse, quantity: 0 }]))).rejects.toThrow(
      InvalidPosting,
    );
  });

  it('keeps posted lines append-only: shearpath_app can neither change nor delete one', async () => {
    const { workspace, run, warehouse, sheets } = await setUp();
    await run((tx) => post(tx, 'opening', [{ itemId: sheets, locationId: warehouse, quantity: 5 }]));
    const scoped = (statement: ReturnType<typeof sql>) =>
      inUnitOfWork(app, workspace, (tx) => tx.query(statement));
    await expect(scoped(sql`update ledger.stock_line set quantity = 50`)).rejects.toThrow(/permission denied/);
    await expect(scoped(sql`delete from ledger.stock_line`)).rejects.toThrow(/permission denied/);
    await expect(scoped(sql`delete from ledger.balance`)).rejects.toThrow(/permission denied/);
    await expect(scoped(sql`update ledger.stock_txn set kind = 'correction'`)).rejects.toThrow(/permission denied/);
  });

  it("shows a workspace only its own locations, lines and balances (ADR 0015)", async () => {
    const one = await setUp();
    const two = await setUp();
    await one.run((tx) => post(tx, 'opening', [{ itemId: one.sheets, locationId: one.warehouse, quantity: 3 }]));
    expect(await two.run((tx) => balances(tx))).toEqual([]);
    // Another workspace's ids don't resolve either: the foreign keys can't see them.
    await expect(
      two.run((tx) => post(tx, 'opening', [{ itemId: one.sheets, locationId: two.warehouse, quantity: 1 }])),
    ).rejects.toThrow(/foreign key/);
  });

  it('finds a balance that no longer matches its lines', async () => {
    const { run, warehouse, sheets } = await setUp();
    await run((tx) => post(tx, 'opening', [{ itemId: sheets, locationId: warehouse, quantity: 4 }]));
    // Only the superuser can do this; the check is there for bugs and hand edits.
    await psql(db, `UPDATE ledger.balance SET quantity = 7 WHERE item_id = '${sheets}'`);
    expect(await run((tx) => drift(tx))).toEqual([{ itemId: sheets, locationId: warehouse, stored: 7, replayed: 4 }]);
  });
});

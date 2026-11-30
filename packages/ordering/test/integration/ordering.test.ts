import { psql, scratchDatabases } from '@shearpath/db';
import { type Database, DomainRefusal, inUnitOfWork, type WorkspaceTx } from '@shearpath/platform';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { approveOrder, getImport, importOrders, itemsForPlanning, listOrders, rejectOrder } from '../../src/index.ts';

const scratch = scratchDatabases();
afterAll(() => scratch.cleanUp());

let db: string;
let app: Database;
beforeAll(async () => {
  db = await scratch.migrated();
  app = await scratch.pool(db, 'shearpath_app');
});

// The Two-Order Guillotine Scenario's orders, as the fictional upstream system sends them.
const line = { material: 'aluminium', thickness: 2, unit: 'mm', rotationAllowed: true };
const o101 = {
  sourceOrderId: 'O-101',
  sourceRevision: '1',
  customer: 'Fictional Fabrication Ltd',
  items: [{ ...line, sourceLineId: 'O-101-1', width: 500, length: 500, quantity: 8 }],
};
const o102 = {
  sourceOrderId: 'O-102',
  sourceRevision: '1',
  customer: 'Imaginary Interiors',
  items: [{ ...line, sourceLineId: 'O-102-1', width: 300, length: 500, quantity: 6 }],
};
const upstream = 'fictional-erp';

async function setUp() {
  const workspace = await scratch.workspace(db);
  const run = <T>(work: (tx: WorkspaceTx) => Promise<T>) => inUnitOfWork(app, workspace, work);
  const importFrom = (orders: unknown[]) => run((tx) => importOrders(tx, { sourceSystem: upstream, transport: 'api', orders }));
  return { workspace, run, importFrom };
}

const query = async (statement: string) => (await psql(db, statement)).trim();
const refusalOf = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => (error instanceof DomainRefusal ? error.refusal.code : Promise.reject(error)),
  );

describe('import (Order Import)', () => {
  it('imports valid orders pending approval, keeps their upstream ids apart, and records OrderImported', async () => {
    const { workspace, run, importFrom } = await setUp();
    const result = await importFrom([o101, o102]);
    expect(result.records).toEqual([
      { position: 0, sourceOrderId: 'O-101', sourceRevision: '1', outcome: 'imported', orderId: expect.any(String), errors: [] },
      { position: 1, sourceOrderId: 'O-102', sourceRevision: '1', outcome: 'imported', orderId: expect.any(String), errors: [] },
    ]);

    const orders = await run((tx) => listOrders(tx));
    expect(orders).toEqual([
      {
        id: result.records[0]!.orderId,
        importId: result.importId,
        sourceSystem: upstream,
        sourceOrderId: 'O-101',
        sourceRevision: '1',
        customer: 'Fictional Fabrication Ltd',
        status: 'pending_approval',
        items: [
          {
            orderItemId: expect.any(String),
            revision: 1,
            sourceLineId: 'O-101-1',
            material: 'aluminium',
            thicknessMm: 2,
            widthMm: 500,
            lengthMm: 500,
            quantity: 8,
            rotationAllowed: true,
          },
        ],
      },
      expect.objectContaining({ sourceOrderId: 'O-102', status: 'pending_approval' }),
    ]);
    expect(await query(`SELECT string_agg(type || ' ' || (payload->>'sourceOrderId'), ', ' ORDER BY payload->>'sourceOrderId') FROM platform.outbox_event WHERE workspace_id = '${workspace}'`)).toBe(
      'OrderImported O-101, OrderImported O-102',
    );
  });

  it('treats a reimport of the same source order and revision as a duplicate that changes nothing', async () => {
    const { workspace, run, importFrom } = await setUp();
    const first = await importFrom([o101]);
    const again = await importFrom([o101, o102]);
    expect(again.records.map((record) => `${record.sourceOrderId} ${record.outcome}`)).toEqual(['O-101 duplicate', 'O-102 imported']);
    expect(again.records[0]!.orderId).toBe(first.records[0]!.orderId);
    expect((await run((tx) => listOrders(tx))).map((order) => order.sourceOrderId)).toEqual(['O-101', 'O-102']);
    expect(await query(`SELECT count(*) FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = 'OrderImported'`)).toBe('2');
  });

  it('refuses a changed revision of an imported order instead of applying it over the original', async () => {
    const { run, importFrom } = await setUp();
    await importFrom([o101]);
    const revised = await importFrom([{ ...o101, sourceRevision: '2', items: [{ ...o101.items[0]!, quantity: 6 }] }]);
    expect(revised.records[0]).toMatchObject({ outcome: 'rejected', errors: [{ path: 'sourceRevision', code: 'revision-not-supported' }] });
    expect((await run((tx) => listOrders(tx)))[0]).toMatchObject({ sourceRevision: '1', items: [{ quantity: 8 }] });
  });

  it('keeps rejected records with their payload and errors, and reports every outcome in the status lookup', async () => {
    const { run, importFrom } = await setUp();
    const broken = { ...o102, items: [{ ...o102.items[0]!, unit: 'in' }] };
    const result = await importFrom([o101, broken, { ...o101, customer: 'Someone else' }, 42]);
    expect(result.records.map((record) => [record.sourceOrderId, record.outcome, record.errors.map((error) => error.code)])).toEqual([
      ['O-101', 'imported', []],
      ['O-102', 'rejected', ['unsupported-unit', 'no-valid-lines']],
      ['O-101', 'rejected', ['repeated-in-import']],
      [undefined, 'rejected', ['invalid']],
    ]);

    expect(result.records[2]).toEqual({
      position: 2,
      sourceOrderId: 'O-101',
      sourceRevision: '1',
      outcome: 'rejected',
      errors: [expect.objectContaining({ code: 'repeated-in-import' })],
    });

    const status = await run((tx) => getImport(tx, result.importId));
    expect(status).toMatchObject({ sourceSystem: upstream, transport: 'api', importedCount: 1, duplicateCount: 0, rejectedCount: 3 });
    expect(status.records[1]).toEqual({ ...result.records[1], payload: broken });
    expect(status.records[3]).toMatchObject({ payload: 42 });
    expect((await run((tx) => listOrders(tx))).map((order) => order.sourceOrderId)).toEqual(['O-101']);
  });

  it('imports an order whose invalid lines were rejected on their own, listing their errors', async () => {
    const { run, importFrom } = await setUp();
    const result = await importFrom([{ ...o101, items: [...o101.items, { ...o101.items[0]!, sourceLineId: 'O-101-2', quantity: 0 }] }]);
    expect(result.records[0]).toMatchObject({ outcome: 'imported', errors: [{ path: 'items[1].quantity', code: 'invalid' }] });
    expect((await run((tx) => listOrders(tx)))[0]!.items.map((item) => item.sourceLineId)).toEqual(['O-101-1']);
  });

  it('creates an order once when two imports of it race', async () => {
    const { run, importFrom } = await setUp();
    const results = await Promise.all([importFrom([o101]), importFrom([o101])]);
    expect(results.map((result) => result.records[0]!.outcome).sort()).toEqual(['duplicate', 'imported']);
    expect(await run((tx) => listOrders(tx))).toHaveLength(1);
  });

  it('keeps imports per workspace: the same source order is its own order in another workspace', async () => {
    const one = await setUp();
    const other = await setUp();
    const imported = await one.importFrom([o101]);
    expect((await other.importFrom([o101])).records[0]!.outcome).toBe('imported');
    expect(await other.run((tx) => listOrders(tx))).toHaveLength(1);
    expect(await refusalOf(other.run((tx) => getImport(tx, imported.importId)))).toBe('import-not-found');
  });
});

describe('approval (Order Approval)', () => {
  async function pendingOrder() {
    const setup = await setUp();
    const { records } = await setup.importFrom([o101]);
    return { ...setup, orderId: records[0]!.orderId! };
  }

  it('accepts a pending order whole, with an optional note, and records OrderApproved', async () => {
    const { workspace, run, orderId } = await pendingOrder();
    expect(await run((tx) => approveOrder(tx, { orderId, note: 'confirmed by phone' }))).toEqual({ status: 'accepted' });
    expect((await run((tx) => listOrders(tx)))[0]).toMatchObject({
      status: 'accepted',
      decidedAt: expect.any(String),
      decisionNote: 'confirmed by phone',
    });
    expect(await query(`SELECT payload->>'note' FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = 'OrderApproved'`)).toBe(
      'confirmed by phone',
    );
  });

  it('rejects a pending order whole and records OrderRejected', async () => {
    const { workspace, run, orderId } = await pendingOrder();
    expect(await run((tx) => rejectOrder(tx, { orderId }))).toEqual({ status: 'rejected' });
    expect((await run((tx) => listOrders(tx)))[0]).toMatchObject({ status: 'rejected', decidedAt: expect.any(String) });
    expect((await run((tx) => listOrders(tx)))[0]!.decisionNote).toBeUndefined();
    expect(await query(`SELECT count(*) FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = 'OrderRejected'`)).toBe('1');
  });

  it('refuses a decision on an order already decided, and on one that does not exist', async () => {
    const { run, orderId } = await pendingOrder();
    await run((tx) => approveOrder(tx, { orderId }));
    expect(await refusalOf(run((tx) => rejectOrder(tx, { orderId })))).toBe('order-not-pending');
    expect(await refusalOf(run((tx) => approveOrder(tx, { orderId })))).toBe('order-not-pending');
    expect(await refusalOf(run((tx) => approveOrder(tx, { orderId: crypto.randomUUID() })))).toBe('order-not-found');
  });

  it('records exactly one decision when an approval and a rejection race', async () => {
    const { workspace, run, orderId } = await pendingOrder();
    const outcomes = await Promise.all([
      refusalOf(run((tx) => approveOrder(tx, { orderId }))),
      refusalOf(run((tx) => rejectOrder(tx, { orderId }))),
    ]);
    expect(outcomes.filter((outcome) => outcome === undefined)).toHaveLength(1);
    expect(outcomes).toContain('order-not-pending');
    expect(await query(`SELECT count(*) FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type IN ('OrderApproved', 'OrderRejected')`)).toBe('1');
  });
});

describe('order items for Planning (published query)', () => {
  it("gives each named item's latest revision with its order's status, and leaves out unknown ids", async () => {
    const { run, importFrom } = await setUp();
    const { records } = await importFrom([o101, o102]);
    await run((tx) => approveOrder(tx, { orderId: records[0]!.orderId! }));
    const [panel, blank] = (await run((tx) => listOrders(tx))).map((order) => order.items[0]!.orderItemId);
    const items = await run((tx) => itemsForPlanning(tx, [panel!, blank!, crypto.randomUUID()]));
    expect(items.sort((a, b) => a.sourceOrderId.localeCompare(b.sourceOrderId))).toEqual([
      expect.objectContaining({ orderItemId: panel, sourceOrderId: 'O-101', orderStatus: 'accepted', widthMm: 500, quantity: 8, revision: 1 }),
      expect.objectContaining({ orderItemId: blank, sourceOrderId: 'O-102', orderStatus: 'pending_approval', widthMm: 300, quantity: 6 }),
    ]);
  });
});

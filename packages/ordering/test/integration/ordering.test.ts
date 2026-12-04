import { demoActor } from '@shearpath/contracts';
import { psql, scratchDatabases } from '@shearpath/db';
import { type Database, DomainRefusal, inUnitOfWork, type WorkspaceTx } from '@shearpath/platform';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { claimTask, getInbox } from '@shearpath/coordination';
import {
  approveOrder,
  approveRevision,
  getImport,
  importOrders,
  itemsForPlanning,
  listOrders,
  orderTimeline,
  rejectOrder,
  rejectRevision,
} from '../../src/index.ts';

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
// The Mid-Production Change Story's revision: the customer now needs 6 panels, not 8.
const revision2 = { ...o101, sourceRevision: '2', items: [{ ...o101.items[0]!, quantity: 6 }] };

// Planning is downstream of Ordering; the tests say which order items a work order plans.
const planned = new Set<string>();
const ports = { plannedOrderItems: async (_tx: WorkspaceTx, ids: readonly string[]) => ids.filter((id) => planned.has(id)) };

async function setUp() {
  const workspace = await scratch.workspace(db);
  const run = <T>(work: (tx: WorkspaceTx) => Promise<T>) => inUnitOfWork(app, workspace, work);
  const importFrom = (orders: unknown[]) => run((tx) => importOrders(tx, { sourceSystem: upstream, transport: 'api', orders }, ports));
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

  it('refuses a changed revision of an order not yet accepted instead of applying it over the original', async () => {
    const { run, importFrom } = await setUp();
    await importFrom([o101]);
    const revised = await importFrom([revision2]);
    expect(revised.records[0]).toMatchObject({ outcome: 'rejected', errors: [{ path: 'sourceRevision', code: 'order-not-accepted' }] });
    expect((await run((tx) => listOrders(tx)))[0]).toMatchObject({ sourceRevision: '1', items: [{ quantity: 8 }] });
    expect((await run((tx) => listOrders(tx)))[0]!.pendingRevision).toBeUndefined();
  });

  it('keeps rejected records with their payload and errors, and reports every outcome in the status lookup', async () => {
    const { run, importFrom } = await setUp();
    const broken = { ...o102, items: [{ ...o102.items[0]!, unit: 'in' }] };
    const result = await importFrom([o101, broken, { ...o101, customer: 'Someone else' }, 42, null]);
    expect(result.records.map((record) => [record.sourceOrderId, record.outcome, record.errors.map((error) => error.code)])).toEqual([
      ['O-101', 'imported', []],
      ['O-102', 'rejected', ['unsupported-unit', 'no-valid-lines']],
      ['O-101', 'rejected', ['repeated-in-import']],
      [undefined, 'rejected', ['invalid']],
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
    expect(status).toMatchObject({ sourceSystem: upstream, transport: 'api', importedCount: 1, duplicateCount: 0, rejectedCount: 4 });
    expect(status.records[1]).toEqual({ ...result.records[1], payload: broken });
    expect(status.records[3]).toMatchObject({ payload: 42 });
    expect(status.records[4]).toMatchObject({ position: 4, payload: null });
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

describe('revisions (Order Import, Mid-Production Change Story)', () => {
  async function acceptedO101() {
    const context = await setUp();
    const { records } = await context.importFrom([o101]);
    const orderId = records[0]!.orderId!;
    await context.run((tx) => approveOrder(tx, { orderId }));
    const orderItemId = (await context.run((tx) => listOrders(tx)))[0]!.items[0]!.orderItemId;
    return { ...context, orderId, orderItemId };
  }
  const plannerInbox = (run: Awaited<ReturnType<typeof setUp>>['run']) => run((tx) => getInbox(tx, { role: 'planner' }));

  it('imports a changed revision of an accepted order as its new revision, pending approval, and alerts the planner', async () => {
    const { workspace, run, importFrom, orderId, orderItemId } = await acceptedO101();
    const revised = await importFrom([revision2]);
    expect(revised.records).toEqual([
      { position: 0, sourceOrderId: 'O-101', sourceRevision: '2', outcome: 'imported', orderId, revision: 2, errors: [] },
    ]);

    // The order is unchanged until the order approver decides; the revision waits beside it.
    const [order] = await run((tx) => listOrders(tx));
    expect(order).toMatchObject({ id: orderId, sourceRevision: '1', status: 'accepted', items: [{ orderItemId, revision: 1, quantity: 8 }] });
    expect(order!.pendingRevision).toEqual({
      revision: 2,
      sourceRevision: '2',
      importId: revised.importId,
      receivedAt: expect.any(String),
      items: [
        {
          orderItemId,
          sourceLineId: 'O-101-1',
          material: 'aluminium',
          thicknessMm: 2,
          widthMm: 500,
          lengthMm: 500,
          quantity: 6,
          previousQuantity: 8,
          rotationAllowed: true,
        },
      ],
    });
    // Planning still sees revision 1: nothing a revision proposes is plannable before approval.
    expect(await run((tx) => itemsForPlanning(tx, [orderItemId]))).toEqual([expect.objectContaining({ revision: 1, quantity: 8 })]);

    const { alerts } = await plannerInbox(run);
    expect(alerts).toEqual([
      {
        id: expect.any(String),
        role: 'planner',
        kind: 'order-revision-pending',
        subject: { type: 'order', id: orderId },
        message: 'O-101 revision 2 awaits approval: 8 → 6',
        details: { sourceOrderId: 'O-101', revision: 2, inProduction: false, items: [{ orderItemId, quantity: 6, previousQuantity: 8 }] },
        raisedAt: expect.any(String),
      },
    ]);
    expect(await run((tx) => getInbox(tx, { role: 'operator' }))).toEqual({ tasks: [], alerts: [] });
    expect(
      await query(`SELECT string_agg(type, ', ' ORDER BY id) FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type IN ('OrderRevisionImported', 'AlertRaised')`),
    ).toBe('OrderRevisionImported, AlertRaised');
  });

  it("says in the planner's alert when the order is already in production", async () => {
    const { run, importFrom, orderItemId } = await acceptedO101();
    planned.add(orderItemId);
    await importFrom([revision2]);
    const [alert] = (await plannerInbox(run)).alerts;
    expect(alert).toMatchObject({ message: 'O-101 revision 2 awaits approval: 8 → 6, already in production', details: { inProduction: true } });
  });

  it('treats a resent revision as a duplicate that raises nothing new, and an older revision as one too', async () => {
    const { workspace, run, importFrom, orderId } = await acceptedO101();
    await importFrom([revision2]);
    const again = await importFrom([revision2]);
    expect(again.records[0]).toMatchObject({ outcome: 'duplicate', orderId });
    // The latest mapped revision is 2, but revision 1 was mapped too: still a duplicate, not a new revision (#106).
    const older = await importFrom([o101]);
    expect(older.records[0]).toMatchObject({ outcome: 'duplicate', orderId });
    expect((await plannerInbox(run)).alerts).toHaveLength(1);
    expect(await query(`SELECT count(*) FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = 'OrderRevisionImported'`)).toBe('1');
  });

  it('refuses a further revision while one awaits approval', async () => {
    const { importFrom } = await acceptedO101();
    await importFrom([revision2]);
    const third = await importFrom([{ ...revision2, sourceRevision: '3', items: [{ ...o101.items[0]!, quantity: 5 }] }]);
    expect(third.records[0]).toMatchObject({ outcome: 'rejected', errors: [{ path: 'sourceRevision', code: 'revision-pending' }] });
  });

  it('refuses a revision that adds or removes lines', async () => {
    const { run, importFrom } = await acceptedO101();
    const added = { ...revision2, items: [...revision2.items, { ...o101.items[0]!, sourceLineId: 'O-101-2' }] };
    expect((await importFrom([added])).records[0]).toMatchObject({ outcome: 'rejected', errors: [{ path: 'items', code: 'revision-lines-changed' }] });
    const moved = { ...revision2, items: [{ ...revision2.items[0]!, sourceLineId: 'O-101-9' }] };
    expect((await importFrom([moved])).records[0]).toMatchObject({ outcome: 'rejected', errors: [{ path: 'items', code: 'revision-lines-changed' }] });
    expect((await plannerInbox(run)).alerts).toEqual([]);
  });
});

describe('revision approval (Order Approval, Mid-Production Change Story)', () => {
  async function pendingRevision2() {
    const context = await setUp();
    const { records } = await context.importFrom([o101]);
    const orderId = records[0]!.orderId!;
    await context.run((tx) => approveOrder(tx, { orderId }));
    const orderItemId = (await context.run((tx) => listOrders(tx)))[0]!.items[0]!.orderItemId;
    await context.importFrom([revision2]);
    const decide = { orderId, revision: 2 };
    return { ...context, orderId, orderItemId, decide };
  }

  it('makes an approved revision the demand of an order not yet planned, keeping revision 1, with no task', async () => {
    const { workspace, run, orderId, orderItemId, decide } = await pendingRevision2();
    expect(await run((tx) => approveRevision(tx, { ...decide, note: 'customer confirmed by phone' }, ports))).toEqual({ status: 'accepted' });

    const [order] = await run((tx) => listOrders(tx));
    expect(order).toMatchObject({ id: orderId, sourceRevision: '2', items: [{ orderItemId, revision: 2, quantity: 6, sourceLineId: 'O-101-1' }] });
    expect(order!.items).toHaveLength(1);
    expect(order!.pendingRevision).toBeUndefined();
    expect(await run((tx) => itemsForPlanning(tx, [orderItemId]))).toEqual([expect.objectContaining({ revision: 2, quantity: 6 })]);
    expect(await query(`SELECT string_agg(revision || ':' || quantity, ',' ORDER BY revision) FROM ordering.order_item_revision WHERE workspace_id = '${workspace}'`)).toBe('1:8,2:6');
    expect((await run((tx) => getInbox(tx, { role: 'planner' }))).tasks).toEqual([]);
    expect(await query(`SELECT payload->>'inProduction' FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = 'OrderRevisionApproved'`)).toBe('false');
  });

  it("raises the planner's exception task when the order is already in production", async () => {
    const { workspace, run, orderId, orderItemId, decide } = await pendingRevision2();
    planned.add(orderItemId);
    const approved = await run((tx) => approveRevision(tx, decide, ports));
    expect(approved).toEqual({ status: 'accepted', taskId: expect.any(String) });
    const { tasks } = await run((tx) => getInbox(tx, { role: 'planner' }));
    expect(tasks).toEqual([
      expect.objectContaining({
        id: approved.taskId,
        role: 'planner',
        kind: 'order-revision-exception',
        subject: { type: 'order', id: orderId },
        state: 'open',
        title: 'O-101 revision 2 is approved while in production: 8 → 6. Reconcile its work orders.',
        details: { sourceOrderId: 'O-101', revision: 2, items: [{ orderItemId, quantity: 6, previousQuantity: 8 }] },
      }),
    ]);
    expect(
      await query(`SELECT string_agg(type, ', ' ORDER BY id) FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type IN ('OrderRevisionApproved', 'TaskCreated')`),
    ).toBe('OrderRevisionApproved, TaskCreated');
  });

  it('rejects a revision: the order stays at revision 1, the rejection is recorded, and no task is raised', async () => {
    const { workspace, run, orderItemId, decide } = await pendingRevision2();
    planned.add(orderItemId);
    expect(await run((tx) => rejectRevision(tx, { ...decide, note: 'sent in error' }))).toEqual({ status: 'rejected' });
    const [order] = await run((tx) => listOrders(tx));
    expect(order).toMatchObject({ sourceRevision: '1', items: [{ revision: 1, quantity: 8 }] });
    expect(order!.pendingRevision).toBeUndefined();
    expect((await run((tx) => getInbox(tx, { role: 'planner' }))).tasks).toEqual([]);
    expect(await query(`SELECT payload->>'note' FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = 'OrderRevisionRejected'`)).toBe('sent in error');
  });

  it('refuses a decision on a revision already decided, or one that does not exist', async () => {
    const { run, decide } = await pendingRevision2();
    await run((tx) => rejectRevision(tx, decide));
    expect(await refusalOf(run((tx) => approveRevision(tx, decide, ports)))).toBe('revision-not-pending');
    expect(await refusalOf(run((tx) => rejectRevision(tx, decide)))).toBe('revision-not-pending');
    expect(await refusalOf(run((tx) => approveRevision(tx, { ...decide, revision: 3 }, ports)))).toBe('revision-not-found');
  });

  it('takes a next revision once the pending one is decided, numbered after it', async () => {
    const { run, importFrom, decide } = await pendingRevision2();
    await run((tx) => rejectRevision(tx, decide));
    const third = await importFrom([{ ...revision2, sourceRevision: '3', items: [{ ...o101.items[0]!, quantity: 7 }] }]);
    expect(third.records[0]).toMatchObject({ outcome: 'imported', revision: 3 });
    expect((await run((tx) => listOrders(tx)))[0]!.pendingRevision).toMatchObject({ revision: 3, items: [{ quantity: 7, previousQuantity: 8 }] });
  });
});

describe('order timeline (Mid-Production Change Story)', () => {
  it("tells O-101's steps in order, each with its role and time, and leaves out another order's", async () => {
    const { run, importFrom } = await setUp();
    const { records } = await importFrom([o101, o102]);
    const [orderId, otherId] = [records[0]!.orderId!, records[1]!.orderId!];
    await run((tx) => approveOrder(tx, { orderId, note: 'ok' }));
    await run((tx) => approveOrder(tx, { orderId: otherId }));
    planned.add((await run((tx) => listOrders(tx)))[0]!.items[0]!.orderItemId);
    await importFrom([revision2]);
    const { taskId } = await run((tx) => approveRevision(tx, { orderId, revision: 2 }, ports));
    await run((tx) => claimTask(tx, { taskId: taskId!, actor: demoActor('planner') }));

    const timeline = await run((tx) => orderTimeline(tx, orderId));
    expect(timeline.entries.map(({ type, role, summary }) => [type, role, summary])).toEqual([
      ['OrderImported', 'system', 'Order imported from fictional-erp (1 line)'],
      ['OrderApproved', 'planner', 'Order approved: “ok”'],
      ['OrderRevisionImported', 'system', 'Revision 2 imported from fictional-erp: 8 → 6'],
      ['AlertRaised', 'system', 'Alert to the planner: a revision awaits approval'],
      ['OrderRevisionApproved', 'planner', 'Revision 2 approved, already in production: 8 → 6'],
      ['TaskCreated', 'system', 'Task for the planner: revision exception'],
      ['TaskClaimed', 'planner', 'Dana claimed the revision exception'],
    ]);
    const times = timeline.entries.map((entry) => Date.parse(entry.occurredAt));
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect((await run((tx) => orderTimeline(tx, otherId))).entries.map((entry) => entry.type)).toEqual(['OrderImported', 'OrderApproved']);
  });

  it('keeps timelines per workspace, and refuses an order that does not exist', async () => {
    const { importFrom } = await setUp();
    const { records } = await importFrom([o101]);
    const other = await setUp();
    expect(await refusalOf(other.run((tx) => orderTimeline(tx, records[0]!.orderId!)))).toBe('order-not-found');
  });
});

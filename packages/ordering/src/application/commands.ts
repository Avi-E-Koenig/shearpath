import { event } from '@shearpath/contracts';
import { createTask, raiseAlert } from '@shearpath/coordination';
import { DomainRefusal, recordEvent, type WorkspaceTx } from '@shearpath/platform';
import { type FieldError, type ValidOrder, validateOrderRecord } from '../domain/import-validation.ts';
import {
  decideOrder,
  decideRevision as recordRevisionDecision,
  type ImportOutcome,
  insertItemRevision,
  insertFirstItemRevision,
  insertImport,
  insertImportRecords,
  type NewImportRecord,
  insertMapping,
  insertOrder,
  insertOrderRevision,
  type ProposedItem,
  selectMappedOrders,
  selectOrderForRevision,
  selectOrderStatus,
  selectRevision,
} from '../infrastructure/orders-sql.ts';

// Ordering's commands. Each runs inside the caller's unit of work (ADR 0011), so an import and its
// events commit together, and two imports of the same source order can't both create it.

export interface ImportOrders {
  readonly sourceSystem: string;
  readonly transport: 'api';
  /** Records as received; each is validated on its own. */
  readonly orders: readonly unknown[];
}

export interface ImportRecordResult {
  readonly position: number;
  readonly sourceOrderId?: string;
  readonly sourceRevision?: string;
  readonly outcome: ImportOutcome;
  readonly orderId?: string;
  /** Set when the record became a new revision of an order already imported. */
  readonly revision?: number;
  readonly errors: FieldError[];
}

/**
 * What Ordering asks of the contexts downstream of it, which it can't depend on (ADR 0016): the
 * caller passes it in. Which of these order items a work order already plans.
 */
export interface OrderingPorts {
  plannedOrderItems(tx: WorkspaceTx, orderItemIds: readonly string[]): Promise<readonly string[]>;
}

export interface ImportResult {
  readonly importId: string;
  readonly records: ImportRecordResult[];
}

type Decided =
  | { readonly outcome: 'imported'; readonly order: ValidOrder; readonly errors: FieldError[] }
  | { readonly outcome: 'revised'; readonly order: ValidOrder; readonly revision: Revision }
  | { readonly outcome: 'duplicate'; readonly orderId: string; readonly order: ValidOrder }
  | { readonly outcome: 'rejected'; readonly errors: FieldError[]; readonly source: Partial<Pick<ValidOrder, 'sourceOrderId' | 'sourceRevision'>> };

const sourceIds = (record: unknown): Partial<Pick<ValidOrder, 'sourceOrderId' | 'sourceRevision'>> => {
  if (record === null || typeof record !== 'object') return {};
  const { sourceOrderId, sourceRevision } = record as Record<string, unknown>;
  return {
    ...(typeof sourceOrderId === 'string' && { sourceOrderId }),
    ...(typeof sourceRevision === 'string' && { sourceRevision }),
  };
};

/**
 * Import (Order Import): one delivery of orders from upstream. Every record is validated on its
 * own; a valid one becomes an order pending approval, a reimport of a source order and revision
 * already imported is a duplicate that changes nothing, and an invalid one is rejected with field
 * errors. A changed revision of an order already imported becomes a new revision of it, pending
 * approval, and alerts the planner at once (Mid-Production Change Story). The import and every
 * record's outcome are kept, failures included, for audit.
 */
export async function importOrders(tx: WorkspaceTx, command: ImportOrders, ports: OrderingPorts): Promise<ImportResult> {
  // Decide every record first, so the import is written once with its counts.
  const decided: Decided[] = [];
  const seen = new Set<string>();
  const validations = command.orders.map((record) => validateOrderRecord(record));
  // Every order this import names, looked up at once.
  const known = await selectMappedOrders(tx, {
    sourceSystem: command.sourceSystem,
    sourceOrderIds: [...new Set(validations.flatMap((validation) => (validation.ok ? [validation.order.sourceOrderId] : [])))],
  });
  for (const [index, record] of command.orders.entries()) {
    const validation = validations[index]!;
    if (!validation.ok) {
      decided.push({ outcome: 'rejected', errors: validation.errors, source: sourceIds(record) });
      continue;
    }
    const { order } = validation;
    if (seen.has(order.sourceOrderId)) {
      decided.push({
        outcome: 'rejected',
        source: { sourceOrderId: order.sourceOrderId, sourceRevision: order.sourceRevision },
        errors: [
          {
            path: 'sourceOrderId',
            code: 'repeated-in-import',
            message: `order ${JSON.stringify(order.sourceOrderId)} appears more than once in this import`,
          },
        ],
      });
      continue;
    }
    seen.add(order.sourceOrderId);

    const mapped = known.get(order.sourceOrderId);
    if (mapped?.sourceRevisions.includes(order.sourceRevision)) {
      decided.push({ outcome: 'duplicate', orderId: mapped.orderId, order });
    } else if (mapped) {
      const revised = await decideRevision(tx, mapped.orderId, order, validation.rejectedLines.flatMap((line) => line.errors));
      decided.push(
        'errors' in revised
          ? { outcome: 'rejected', source: { sourceOrderId: order.sourceOrderId, sourceRevision: order.sourceRevision }, errors: revised.errors }
          : { outcome: 'revised', order, revision: revised },
      );
    } else {
      decided.push({
        outcome: 'imported',
        order,
        errors: validation.rejectedLines.flatMap((line) => line.errors),
      });
    }
  }

  const count = (outcome: ImportOutcome) => decided.filter((record) => record.outcome === outcome).length;
  const importId = await insertImport(tx, {
    sourceSystem: command.sourceSystem,
    transport: command.transport,
    // A revision is imported too: as a new revision of its order.
    importedCount: count('imported') + decided.filter((record) => record.outcome === 'revised').length,
    duplicateCount: count('duplicate'),
    rejectedCount: count('rejected'),
  });

  const records: ImportRecordResult[] = [];
  const stored: NewImportRecord[] = [];
  for (const [position, record] of decided.entries()) {
    const payload = command.orders[position];
    if (record.outcome === 'rejected') {
      stored.push({ position, outcome: 'rejected', orderId: undefined, payload, errors: record.errors });
      records.push({ position, ...record.source, outcome: 'rejected', errors: record.errors });
      continue;
    }
    if (record.outcome === 'revised') {
      const { order, revision } = record;
      await createRevision(tx, ports, command.sourceSystem, importId, order, revision);
      stored.push({ position, outcome: 'imported', orderId: revision.orderId, payload, errors: [] });
      records.push({
        position,
        sourceOrderId: order.sourceOrderId,
        sourceRevision: order.sourceRevision,
        outcome: 'imported',
        orderId: revision.orderId,
        revision: revision.revision,
        errors: [],
      });
      continue;
    }
    const { order } = record;
    const orderId =
      record.outcome === 'duplicate' ? record.orderId : await createOrder(tx, command.sourceSystem, importId, order);
    const errors = record.outcome === 'imported' ? record.errors : [];
    stored.push({ position, outcome: record.outcome, orderId, payload, errors });
    records.push({
      position,
      sourceOrderId: order.sourceOrderId,
      sourceRevision: order.sourceRevision,
      outcome: record.outcome,
      orderId,
      errors,
    });
  }
  await insertImportRecords(tx, importId, stored);
  return { importId, records };
}

/** A new order pending approval, its item revisions, their upstream ids, and OrderImported. */
async function createOrder(tx: WorkspaceTx, sourceSystem: string, importId: string, order: ValidOrder): Promise<string> {
  const source = { sourceSystem, sourceOrderId: order.sourceOrderId, sourceRevision: order.sourceRevision, importId };
  const orderId = await insertOrder(tx, { importId, customer: order.customer });
  await insertMapping(tx, { ...source, kind: 'order', internalId: orderId });
  const items = [];
  for (const item of order.items) {
    const orderItemId = await insertFirstItemRevision(tx, orderId, item);
    await insertMapping(tx, { ...source, kind: 'order_item', sourceLineId: item.sourceLineId, internalId: orderItemId });
    items.push({ orderItemId, revision: 1, quantity: item.quantity });
  }
  await recordEvent(tx, event('OrderImported', 1, { orderId, ...source, items }));
  return orderId;
}

interface Revision {
  readonly orderId: string;
  readonly revision: number;
  readonly items: readonly ProposedItem[];
}

const revisionRefusal = (path: string, code: string, message: string) => ({ errors: [{ path, code, message }] });

/**
 * Whether a changed upstream order can be a new revision of the order it maps to: only an accepted
 * order, with no revision already pending, and the same lines. Release B revises lines; it doesn't
 * add or remove them.
 */
async function decideRevision(
  tx: WorkspaceTx,
  orderId: string,
  order: ValidOrder,
  lineErrors: readonly FieldError[],
): Promise<Revision | { errors: FieldError[] }> {
  const current = await selectOrderForRevision(tx, orderId);
  const name = JSON.stringify(order.sourceOrderId);
  if (current.status !== 'accepted') {
    const status = current.status === 'pending_approval' ? 'still pending approval' : 'rejected';
    return revisionRefusal('sourceRevision', 'order-not-accepted', `order ${name} is ${status}; only an accepted order takes a revision`);
  }
  if (current.pending) {
    return revisionRefusal('sourceRevision', 'revision-pending', `order ${name} already has a revision awaiting approval`);
  }
  if (lineErrors.length > 0) return { errors: [...lineErrors] };
  const lines = (ids: readonly string[]) => [...ids].sort().join(',');
  if (lines(order.items.map((item) => item.sourceLineId)) !== lines(current.items.map((item) => item.sourceLineId))) {
    return revisionRefusal('items', 'revision-lines-changed', `a revision of order ${name} must keep the same lines; adding or removing lines isn't supported yet`);
  }
  const items = order.items.map((item) => {
    const now = current.items.find((found) => found.sourceLineId === item.sourceLineId)!;
    return { ...item, orderItemId: now.orderItemId, previousQuantity: now.quantity };
  });
  return { orderId, revision: current.latestRevision + 1, items };
}

/** A new revision of an order, pending approval; its upstream ids; OrderRevisionImported; and the planner's alert. */
async function createRevision(
  tx: WorkspaceTx,
  ports: OrderingPorts,
  sourceSystem: string,
  importId: string,
  order: ValidOrder,
  revision: Revision,
): Promise<void> {
  const { orderId, items } = revision;
  const source = { sourceSystem, sourceOrderId: order.sourceOrderId, sourceRevision: order.sourceRevision, importId };
  await insertOrderRevision(tx, { orderId, revision: revision.revision, importId, sourceRevision: order.sourceRevision, items });
  await insertMapping(tx, { ...source, kind: 'order', internalId: orderId });
  for (const item of items) {
    await insertMapping(tx, { ...source, kind: 'order_item', sourceLineId: item.sourceLineId, internalId: item.orderItemId });
  }
  const changes = items.map((item) => ({ orderItemId: item.orderItemId, quantity: item.quantity, previousQuantity: item.previousQuantity }));
  await recordEvent(tx, event('OrderRevisionImported', 1, { orderId, revision: revision.revision, ...source, items: changes }));

  const planned = await ports.plannedOrderItems(tx, items.map((item) => item.orderItemId));
  const inProduction = planned.length > 0;
  const quantities = items.map((item) => `${item.previousQuantity} → ${item.quantity}`).join(', ');
  await raiseAlert(tx, {
    role: 'planner',
    kind: 'order-revision-pending',
    subject: { type: 'order', id: orderId },
    message: `${order.sourceOrderId} revision ${revision.revision} awaits approval: ${quantities}${inProduction ? ', already in production' : ''}`,
    details: { sourceOrderId: order.sourceOrderId, revision: revision.revision, inProduction, items: changes },
  });
}

export interface DecideOrder {
  readonly orderId: string;
  readonly note?: string;
}

/** Order Approval: the order approver accepts a pending order whole; its items become plannable demand. */
export async function approveOrder(tx: WorkspaceTx, command: DecideOrder): Promise<{ status: 'accepted' }> {
  await decide(tx, command, 'accepted');
  await recordEvent(tx, event('OrderApproved', 1, { orderId: command.orderId, note: command.note }));
  return { status: 'accepted' };
}

/** Order Approval: the order approver rejects a pending order whole; none of it will be planned. */
export async function rejectOrder(tx: WorkspaceTx, command: DecideOrder): Promise<{ status: 'rejected' }> {
  await decide(tx, command, 'rejected');
  await recordEvent(tx, event('OrderRejected', 1, { orderId: command.orderId, note: command.note }));
  return { status: 'rejected' };
}

async function decide(tx: WorkspaceTx, command: DecideOrder, status: 'accepted' | 'rejected'): Promise<void> {
  if (await decideOrder(tx, command.orderId, { status, note: command.note })) return;
  const current = await selectOrderStatus(tx, command.orderId);
  if (!current) throw new DomainRefusal({ status: 404, code: 'order-not-found', detail: 'no such order' });
  throw new DomainRefusal({
    status: 409,
    code: 'order-not-pending',
    detail: `the order was already ${current === 'accepted' ? 'accepted' : 'rejected'}`,
  });
}

export interface DecideRevision {
  readonly orderId: string;
  readonly revision: number;
  readonly note?: string;
}

async function pendingRevision(tx: WorkspaceTx, command: DecideRevision) {
  const found = await selectRevision(tx, command.orderId, command.revision);
  if (!found) throw new DomainRefusal({ status: 404, code: 'revision-not-found', detail: 'no such order revision' });
  if (found.status !== 'pending_approval') {
    throw new DomainRefusal({ status: 409, code: 'revision-not-pending', detail: `the revision was already ${found.status}` });
  }
  return found;
}

async function recordDecision(tx: WorkspaceTx, command: DecideRevision, status: 'accepted' | 'rejected'): Promise<void> {
  if (!(await recordRevisionDecision(tx, command, { status, note: command.note }))) {
    throw new DomainRefusal({ status: 409, code: 'revision-not-pending', detail: 'the revision was decided meanwhile' });
  }
}

/**
 * Order Approval of a revision: the order approver accepts it, and its items become new revisions
 * of the order's items, the order's demand from now on; earlier revisions stay. An order already in
 * production isn't rewritten: the planner gets an exception task to reconcile it (Mid-Production
 * Change Story). Otherwise the new revision simply is the demand.
 */
export async function approveRevision(
  tx: WorkspaceTx,
  command: DecideRevision,
  ports: OrderingPorts,
): Promise<{ status: 'accepted'; taskId?: string }> {
  const revision = await pendingRevision(tx, command);
  await recordDecision(tx, command, 'accepted');
  for (const item of revision.items) await insertItemRevision(tx, command.orderId, command.revision, item);
  const changes = revision.items.map((item) => ({ orderItemId: item.orderItemId, quantity: item.quantity, previousQuantity: item.previousQuantity }));
  const inProduction = (await ports.plannedOrderItems(tx, changes.map((item) => item.orderItemId))).length > 0;
  await recordEvent(
    tx,
    event('OrderRevisionApproved', 1, { orderId: command.orderId, revision: command.revision, inProduction, items: changes, note: command.note }),
  );
  if (!inProduction) return { status: 'accepted' };

  const quantities = changes.map((item) => `${item.previousQuantity} → ${item.quantity}`).join(', ');
  const taskId = await createTask(tx, {
    role: 'planner',
    kind: 'order-revision-exception',
    subject: { type: 'order', id: command.orderId },
    title: `${revision.sourceOrderId} revision ${command.revision} is approved while in production: ${quantities}. Reconcile its work orders.`,
    details: { sourceOrderId: revision.sourceOrderId, revision: command.revision, items: changes },
  });
  return { status: 'accepted', taskId };
}

/** Order Approval of a revision: the order approver rejects it; the order stays at its current revision. */
export async function rejectRevision(tx: WorkspaceTx, command: DecideRevision): Promise<{ status: 'rejected' }> {
  await pendingRevision(tx, command);
  await recordDecision(tx, command, 'rejected');
  await recordEvent(tx, event('OrderRevisionRejected', 1, { orderId: command.orderId, revision: command.revision, note: command.note }));
  return { status: 'rejected' };
}

import { event } from '@shearpath/contracts';
import { DomainRefusal, recordEvent, type WorkspaceTx } from '@shearpath/platform';
import { type FieldError, type ValidOrder, validateOrderRecord } from '../domain/import-validation.ts';
import {
  decideOrder,
  type ImportOutcome,
  insertFirstItemRevision,
  insertImport,
  insertImportRecord,
  insertMapping,
  insertOrder,
  selectMappedOrder,
  selectOrderStatus,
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
  readonly errors: FieldError[];
}

export interface ImportResult {
  readonly importId: string;
  readonly records: ImportRecordResult[];
}

type Decided =
  | { readonly outcome: 'imported'; readonly order: ValidOrder; readonly errors: FieldError[] }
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
 * errors. The import and every record's outcome are kept, failures included, for audit.
 */
export async function importOrders(tx: WorkspaceTx, command: ImportOrders): Promise<ImportResult> {
  // Decide every record first, so the import is written once with its counts.
  const decided: Decided[] = [];
  const seen = new Set<string>();
  for (const record of command.orders) {
    const validation = validateOrderRecord(record);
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

    const mapped = await selectMappedOrder(tx, { sourceSystem: command.sourceSystem, sourceOrderId: order.sourceOrderId });
    if (mapped?.sourceRevision === order.sourceRevision) {
      decided.push({ outcome: 'duplicate', orderId: mapped.orderId, order });
    } else if (mapped) {
      // A changed upstream order becomes a proposed revision for approval in release B
      // (Mid-Production Change Story); until then it is refused, never applied over the original.
      decided.push({
        outcome: 'rejected',
        source: { sourceOrderId: order.sourceOrderId, sourceRevision: order.sourceRevision },
        errors: [
          {
            path: 'sourceRevision',
            code: 'revision-not-supported',
            message: `order ${JSON.stringify(order.sourceOrderId)} was imported at revision ${JSON.stringify(mapped.sourceRevision)}; a changed revision can't be imported yet`,
          },
        ],
      });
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
    importedCount: count('imported'),
    duplicateCount: count('duplicate'),
    rejectedCount: count('rejected'),
  });

  const records: ImportRecordResult[] = [];
  for (const [position, record] of decided.entries()) {
    const payload = command.orders[position];
    if (record.outcome === 'rejected') {
      await insertImportRecord(tx, { importId, position, outcome: 'rejected', orderId: undefined, payload, errors: record.errors });
      records.push({ position, ...record.source, outcome: 'rejected', errors: record.errors });
      continue;
    }
    const { order } = record;
    const orderId =
      record.outcome === 'duplicate' ? record.orderId : await createOrder(tx, command.sourceSystem, importId, order);
    const errors = record.outcome === 'imported' ? record.errors : [];
    await insertImportRecord(tx, { importId, position, outcome: record.outcome, orderId, payload, errors });
    records.push({
      position,
      sourceOrderId: order.sourceOrderId,
      sourceRevision: order.sourceRevision,
      outcome: record.outcome,
      orderId,
      errors,
    });
  }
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

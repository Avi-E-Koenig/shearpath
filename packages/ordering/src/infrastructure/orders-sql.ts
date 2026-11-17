import { json, sql, type WorkspaceTx } from '@shearpath/platform';
import { z } from 'zod';
import type { FieldError, ValidOrderItem } from '../domain/import-validation.ts';

// Ordering's SQL (ADR 0018): imports, their records, orders, order item revisions and the upstream
// id mapping. Rows parsed with zod; workspace_id comes from the transaction's workspace.

const IdRow = z.object({ id: z.uuid() });
const Timestamp = z.coerce.date().transform((date) => date.toISOString());
const Millimetres = z.coerce.number(); // numeric arrives as text

export type ImportOutcome = 'imported' | 'duplicate' | 'rejected';
export type OrderStatus = 'pending_approval' | 'accepted' | 'rejected';

/** The order a source order id already maps to, with the revision it was imported at. */
export async function selectMappedOrder(
  tx: WorkspaceTx,
  key: { sourceSystem: string; sourceOrderId: string },
): Promise<{ orderId: string; sourceRevision: string } | undefined> {
  const rows = await tx.query(sql`
    select internal_id as "orderId", source_revision as "sourceRevision"
    from ordering.external_id_map
    where source_system = ${key.sourceSystem} and kind = 'order' and source_order_id = ${key.sourceOrderId}
  `);
  return rows[0] && z.object({ orderId: z.uuid(), sourceRevision: z.string() }).parse(rows[0]);
}

export async function insertImport(
  tx: WorkspaceTx,
  batch: { sourceSystem: string; transport: 'api'; importedCount: number; duplicateCount: number; rejectedCount: number },
): Promise<string> {
  const rows = await tx.query(sql`
    insert into ordering.import_batch (source_system, transport, imported_count, duplicate_count, rejected_count)
    values (${batch.sourceSystem}, ${batch.transport}, ${batch.importedCount}, ${batch.duplicateCount}, ${batch.rejectedCount})
    returning id
  `);
  return IdRow.parse(rows[0]).id;
}

export async function insertImportRecord(
  tx: WorkspaceTx,
  record: {
    importId: string;
    position: number;
    outcome: ImportOutcome;
    orderId: string | undefined;
    payload: unknown;
    errors: readonly FieldError[];
  },
): Promise<void> {
  await tx.query(sql`
    insert into ordering.import_record (import_id, position, outcome, order_id, payload, errors)
    values (${record.importId}, ${record.position}, ${record.outcome}, ${record.orderId ?? null},
            ${json(record.payload)}::jsonb, ${json(record.errors)}::jsonb)
  `);
}

export async function insertOrder(tx: WorkspaceTx, order: { importId: string; customer: string }): Promise<string> {
  const rows = await tx.query(sql`
    insert into ordering."order" (import_id, customer) values (${order.importId}, ${order.customer}) returning id
  `);
  return IdRow.parse(rows[0]).id;
}

/** Revision 1 of a new order item; returns the item's identity. */
export async function insertFirstItemRevision(
  tx: WorkspaceTx,
  orderId: string,
  item: ValidOrderItem,
): Promise<string> {
  const rows = await tx.query(sql`
    insert into ordering.order_item_revision
      (revision, order_id, position, material, thickness_mm, width_mm, length_mm, quantity, rotation_allowed)
    values (1, ${orderId}, ${item.position}, ${item.material}, ${item.thicknessMm}, ${item.widthMm}, ${item.lengthMm},
            ${item.quantity}, ${item.rotationAllowed})
    returning order_item_id as id
  `);
  return IdRow.parse(rows[0]).id;
}

export async function insertMapping(
  tx: WorkspaceTx,
  mapping: {
    sourceSystem: string;
    kind: 'order' | 'order_item';
    sourceOrderId: string;
    sourceLineId?: string;
    sourceRevision: string;
    internalId: string;
    importId: string;
  },
): Promise<void> {
  await tx.query(sql`
    insert into ordering.external_id_map
      (source_system, kind, source_order_id, source_line_id, source_revision, internal_id, import_id)
    values (${mapping.sourceSystem}, ${mapping.kind}, ${mapping.sourceOrderId}, ${mapping.sourceLineId ?? null},
            ${mapping.sourceRevision}, ${mapping.internalId}, ${mapping.importId})
  `);
}

/**
 * Records the order approver's decision on a pending order. False if it was no longer pending,
 * so of two decisions racing for one order at most one is recorded.
 */
export async function decideOrder(
  tx: WorkspaceTx,
  orderId: string,
  decision: { status: 'accepted' | 'rejected'; note: string | undefined },
): Promise<boolean> {
  const rows = await tx.query(sql`
    update ordering."order" set status = ${decision.status}, decided_at = now(), decision_note = ${decision.note ?? null}
    where id = ${orderId} and status = 'pending_approval'
    returning id
  `);
  return rows.length === 1;
}

export async function selectOrderStatus(tx: WorkspaceTx, orderId: string): Promise<OrderStatus | undefined> {
  const rows = await tx.query(sql`select status from ordering."order" where id = ${orderId}`);
  return rows[0] && z.object({ status: z.enum(['pending_approval', 'accepted', 'rejected']) }).parse(rows[0]).status;
}

const OrderItemRow = z.object({
  orderItemId: z.uuid(),
  revision: z.number().int().positive(),
  sourceLineId: z.string(),
  material: z.string(),
  thicknessMm: Millimetres,
  widthMm: Millimetres,
  lengthMm: Millimetres,
  quantity: z.number().int().positive(),
  rotationAllowed: z.boolean(),
});

const OrderRow = z.object({
  id: z.uuid(),
  importId: z.uuid(),
  sourceSystem: z.string(),
  sourceOrderId: z.string(),
  sourceRevision: z.string(),
  customer: z.string(),
  status: z.enum(['pending_approval', 'accepted', 'rejected']),
  decidedAt: Timestamp.nullable().transform((value) => value ?? undefined),
  decisionNote: z.string().nullable().transform((value) => value ?? undefined),
  items: z.array(OrderItemRow),
});
export type Order = z.infer<typeof OrderRow>;

/**
 * Every order, oldest import first and in import order, with its upstream ids and item revisions
 * (release A: revision 1 only); or only those with this upstream id, from this source system if named.
 */
export async function selectOrders(
  tx: WorkspaceTx,
  filter: { sourceOrderId?: string; sourceSystem?: string } = {},
): Promise<Order[]> {
  const rows = await tx.query(sql`
    select o.id, o.import_id as "importId", m.source_system as "sourceSystem", m.source_order_id as "sourceOrderId",
           m.source_revision as "sourceRevision", o.customer, o.status, o.decided_at as "decidedAt",
           o.decision_note as "decisionNote",
           coalesce((
             select json_agg(json_build_object(
                      'orderItemId', r.order_item_id, 'revision', r.revision, 'sourceLineId', im.source_line_id,
                      'material', r.material, 'thicknessMm', r.thickness_mm, 'widthMm', r.width_mm,
                      'lengthMm', r.length_mm, 'quantity', r.quantity, 'rotationAllowed', r.rotation_allowed)
                    order by r.position)
             from ordering.order_item_revision r
             join ordering.external_id_map im
               on im.workspace_id = r.workspace_id and im.kind = 'order_item' and im.internal_id = r.order_item_id
                 and im.source_revision = m.source_revision
             where r.workspace_id = o.workspace_id and r.order_id = o.id
           ), '[]') as items
    from ordering."order" o
    join ordering.import_batch b on b.workspace_id = o.workspace_id and b.id = o.import_id
    join ordering.external_id_map m on m.workspace_id = o.workspace_id and m.kind = 'order' and m.internal_id = o.id
    join ordering.import_record ir
      on ir.workspace_id = o.workspace_id and ir.import_id = o.import_id and ir.order_id = o.id and ir.outcome = 'imported'
    where (${filter.sourceOrderId ?? null}::text is null or m.source_order_id = ${filter.sourceOrderId ?? null})
      and (${filter.sourceSystem ?? null}::text is null or m.source_system = ${filter.sourceSystem ?? null})
    order by b.received_at, b.id, ir.position
  `);
  return z.array(OrderRow).parse(rows);
}

const absentIfNull = <T extends z.ZodType>(schema: T) => schema.nullable().transform((value) => value ?? undefined);

const ImportRecordRow = z.object({
  position: z.number().int().nonnegative(),
  sourceOrderId: absentIfNull(z.string()),
  sourceRevision: absentIfNull(z.string()),
  outcome: z.enum(['imported', 'duplicate', 'rejected']),
  orderId: absentIfNull(z.uuid()),
  payload: z.unknown(),
  errors: z.array(z.object({ path: z.string(), code: z.string(), message: z.string() })),
});
export type ImportRecord = z.infer<typeof ImportRecordRow>;

const ImportRow = z.object({
  id: z.uuid(),
  sourceSystem: z.string(),
  transport: z.enum(['api']),
  receivedAt: Timestamp,
  importedCount: z.number().int(),
  duplicateCount: z.number().int(),
  rejectedCount: z.number().int(),
  records: z.array(ImportRecordRow),
});
export type Import = z.infer<typeof ImportRow>;

/** An import with every record's outcome and errors, in the order they arrived. */
export async function selectImport(tx: WorkspaceTx, importId: string): Promise<Import | undefined> {
  const rows = await tx.query(sql`
    select b.id, b.source_system as "sourceSystem", b.transport, b.received_at as "receivedAt",
           b.imported_count as "importedCount", b.duplicate_count as "duplicateCount", b.rejected_count as "rejectedCount",
           coalesce((
             select json_agg(json_build_object(
                      'position', r.position,
                      'sourceOrderId', case when jsonb_typeof(r.payload->'sourceOrderId') = 'string' then r.payload->>'sourceOrderId' end,
                      'sourceRevision', case when jsonb_typeof(r.payload->'sourceRevision') = 'string' then r.payload->>'sourceRevision' end,
                      'outcome', r.outcome, 'orderId', r.order_id, 'payload', r.payload,
                      'errors', r.errors)
                    order by r.position)
             from ordering.import_record r
             where r.workspace_id = b.workspace_id and r.import_id = b.id
           ), '[]') as records
    from ordering.import_batch b
    where b.id = ${importId}
  `);
  return rows[0] && ImportRow.parse(rows[0]);
}

const PlannableItemRow = OrderItemRow.extend({
  orderId: z.uuid(),
  sourceOrderId: z.string(),
  orderStatus: z.enum(['pending_approval', 'accepted', 'rejected']),
});
export type PlannableItem = z.infer<typeof PlannableItemRow>;

/** The named order items' latest revisions, with their orders' status; unknown ids are left out. */
export async function selectItemsForPlanning(tx: WorkspaceTx, orderItemIds: readonly string[]): Promise<PlannableItem[]> {
  const rows = await tx.query(sql`
    select r.order_item_id as "orderItemId", r.revision, im.source_line_id as "sourceLineId", r.material,
           r.thickness_mm as "thicknessMm", r.width_mm as "widthMm", r.length_mm as "lengthMm", r.quantity,
           r.rotation_allowed as "rotationAllowed", o.id as "orderId", m.source_order_id as "sourceOrderId",
           o.status as "orderStatus"
    from ordering.order_item_revision r
    join ordering."order" o on o.workspace_id = r.workspace_id and o.id = r.order_id
    join ordering.external_id_map m on m.workspace_id = o.workspace_id and m.kind = 'order' and m.internal_id = o.id
    join ordering.external_id_map im
      on im.workspace_id = r.workspace_id and im.kind = 'order_item' and im.internal_id = r.order_item_id
         and im.source_revision = m.source_revision
    where r.order_item_id = any(${orderItemIds}::uuid[])
      and r.revision = (select max(latest.revision) from ordering.order_item_revision latest
                        where latest.workspace_id = r.workspace_id and latest.order_item_id = r.order_item_id)
  `);
  return z.array(PlannableItemRow).parse(rows);
}

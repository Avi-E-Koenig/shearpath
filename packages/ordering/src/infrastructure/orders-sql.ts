import { json, sql, Timestamp, type WorkspaceTx } from '@shearpath/platform';
import { z } from 'zod';
import type { FieldError, ValidOrderItem } from '../domain/import-validation.ts';

// Ordering's SQL (ADR 0018): imports, their records, orders, order item revisions and the upstream
// id mapping. Rows parsed with zod; workspace_id comes from the transaction's workspace.

const IdRow = z.object({ id: z.uuid() });
const Millimetres = z.coerce.number(); // numeric arrives as text

export type ImportOutcome = 'imported' | 'duplicate' | 'rejected';
export type OrderStatus = 'pending_approval' | 'accepted' | 'rejected';

/**
 * The order a source order id already maps to, with every source revision mapped to it, oldest
 * first; the last is the latest. Each revision maps once, so its import says when it arrived.
 */
export async function selectMappedOrders(
  tx: WorkspaceTx,
  key: { sourceSystem: string; sourceOrderIds: readonly string[] },
): Promise<Map<string, { orderId: string; sourceRevisions: string[] }>> {
  const rows = await tx.query(sql`
    select m.source_order_id as "sourceOrderId", m.internal_id as "orderId", m.source_revision as "sourceRevision"
    from ordering.external_id_map m
    join ordering.import_batch b on b.workspace_id = m.workspace_id and b.id = m.import_id
    where m.source_system = ${key.sourceSystem} and m.kind = 'order' and m.source_order_id = any(${key.sourceOrderIds}::text[])
    order by b.received_at, b.id
  `);
  const mapped = new Map<string, { orderId: string; sourceRevisions: string[] }>();
  for (const row of z.array(z.object({ sourceOrderId: z.string(), orderId: z.uuid(), sourceRevision: z.string() })).parse(rows)) {
    const found = mapped.get(row.sourceOrderId);
    if (found) found.sourceRevisions.push(row.sourceRevision);
    else mapped.set(row.sourceOrderId, { orderId: row.orderId, sourceRevisions: [row.sourceRevision] });
  }
  return mapped;
}

const CurrentItemRow = z.object({
  orderItemId: z.uuid(),
  sourceLineId: z.string(),
  revision: z.number().int().positive(),
  quantity: z.number().int().positive(),
});

/** An order as a revision meets it: its status, its latest revision, whether one is pending, and its items now. */
export async function selectOrderForRevision(
  tx: WorkspaceTx,
  orderId: string,
): Promise<{ status: OrderStatus; latestRevision: number; pending: boolean; items: z.infer<typeof CurrentItemRow>[] }> {
  const rows = await tx.query(sql`
    select o.status,
           1 + (select count(*)::int from ordering.order_revision v where v.workspace_id = o.workspace_id and v.order_id = o.id)
             as "latestRevision",
           exists (select 1 from ordering.order_revision v
                   where v.workspace_id = o.workspace_id and v.order_id = o.id and v.status = 'pending_approval') as pending,
           coalesce((
             select json_agg(json_build_object('orderItemId', r.order_item_id, 'sourceLineId', im.source_line_id,
                                               'revision', r.revision, 'quantity', r.quantity) order by r.position)
             from ordering.order_item_revision r
             join ordering.external_id_map im
               on im.workspace_id = r.workspace_id and im.kind = 'order_item' and im.internal_id = r.order_item_id
                 and im.import_id = o.import_id
             where r.workspace_id = o.workspace_id and r.order_id = o.id
               and r.revision = (select max(latest.revision) from ordering.order_item_revision latest
                                 where latest.workspace_id = r.workspace_id and latest.order_item_id = r.order_item_id)
           ), '[]') as items
    from ordering."order" o
    where o.id = ${orderId}
  `);
  return z
    .object({
      status: z.enum(['pending_approval', 'accepted', 'rejected']),
      latestRevision: z.number().int().positive(),
      pending: z.boolean(),
      items: z.array(CurrentItemRow),
    })
    .parse(rows[0]);
}

/** A proposed item of a revision, as stored with it until the order approver decides. */
export interface ProposedItem extends ValidOrderItem {
  readonly orderItemId: string;
  readonly previousQuantity: number;
}

/** A new revision of an order, pending approval, with its proposed items. */
export async function insertOrderRevision(
  tx: WorkspaceTx,
  revision: { orderId: string; revision: number; importId: string; sourceRevision: string; items: readonly ProposedItem[] },
): Promise<void> {
  await tx.query(sql`
    insert into ordering.order_revision (order_id, revision, import_id, source_revision, items)
    values (${revision.orderId}, ${revision.revision}, ${revision.importId}, ${revision.sourceRevision},
            ${json(revision.items)}::jsonb)
  `);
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

export interface NewImportRecord {
  position: number;
  outcome: ImportOutcome;
  orderId: string | undefined;
  payload: unknown;
  errors: readonly FieldError[];
}

/** Every record of an import, in one insert. */
export async function insertImportRecords(tx: WorkspaceTx, importId: string, records: readonly NewImportRecord[]): Promise<void> {
  if (records.length === 0) return;
  // Parallel arrays, so a record whose payload is JSON null is stored as that, as one insert did.
  await tx.query(sql`
    insert into ordering.import_record (import_id, position, outcome, order_id, payload, errors)
    select ${importId}, r.position, r.outcome, r.order_id, r.payload, r.errors
    from unnest(${records.map((r) => r.position)}::int[], ${records.map((r) => r.outcome)}::text[],
                ${records.map((r) => r.orderId ?? null)}::uuid[], ${records.map((r) => json(r.payload))}::jsonb[],
                ${records.map((r) => json(r.errors))}::jsonb[]) as r(position, outcome, order_id, payload, errors)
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
  pendingRevision: z
    .object({
      revision: z.number().int().min(2),
      sourceRevision: z.string(),
      importId: z.uuid(),
      receivedAt: Timestamp,
      items: z.array(OrderItemRow.omit({ revision: true }).extend({ previousQuantity: z.number().int().positive() })),
    })
    .nullable()
    .transform((value) => value ?? undefined),
});
export type Order = z.infer<typeof OrderRow>;

/**
 * Every order, oldest import first and in import order, with its upstream ids, its current source
 * revision and each item's latest (accepted) revision, and a revision pending approval if any; or
 * only those with this upstream id, from this source system if named.
 */
export async function selectOrders(
  tx: WorkspaceTx,
  filter: { sourceOrderId?: string; sourceSystem?: string } = {},
): Promise<Order[]> {
  const rows = await tx.query(sql`
    select o.id, o.import_id as "importId", m.source_system as "sourceSystem", m.source_order_id as "sourceOrderId",
           -- The current revision's: the latest accepted revision, or the order's own.
           coalesce((select v.source_revision from ordering.order_revision v
                     where v.workspace_id = o.workspace_id and v.order_id = o.id and v.status = 'accepted'
                     order by v.revision desc limit 1), m.source_revision) as "sourceRevision",
           o.customer, o.status, o.decided_at as "decidedAt",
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
                 and im.import_id = o.import_id
             where r.workspace_id = o.workspace_id and r.order_id = o.id
               and r.revision = (select max(latest.revision) from ordering.order_item_revision latest
                                 where latest.workspace_id = r.workspace_id and latest.order_item_id = r.order_item_id)
           ), '[]') as items,
           (select json_build_object(
                     'revision', v.revision, 'sourceRevision', v.source_revision, 'importId', v.import_id,
                     'receivedAt', v.received_at, 'items', v.items)
            from ordering.order_revision v
            where v.workspace_id = o.workspace_id and v.order_id = o.id and v.status = 'pending_approval') as "pendingRevision"
    from ordering."order" o
    join ordering.import_batch b on b.workspace_id = o.workspace_id and b.id = o.import_id
    -- The order's own mapping: a revision maps the same order again, through its own import.
    join ordering.external_id_map m
      on m.workspace_id = o.workspace_id and m.kind = 'order' and m.internal_id = o.id and m.import_id = o.import_id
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
    join ordering.external_id_map m
      on m.workspace_id = o.workspace_id and m.kind = 'order' and m.internal_id = o.id and m.import_id = o.import_id
    join ordering.external_id_map im
      on im.workspace_id = r.workspace_id and im.kind = 'order_item' and im.internal_id = r.order_item_id
         and im.import_id = o.import_id
    where r.order_item_id = any(${orderItemIds}::uuid[])
      and r.revision = (select max(latest.revision) from ordering.order_item_revision latest
                        where latest.workspace_id = r.workspace_id and latest.order_item_id = r.order_item_id)
  `);
  return z.array(PlannableItemRow).parse(rows);
}

const RevisionRow = z.object({
  status: z.enum(['pending_approval', 'accepted', 'rejected']),
  sourceOrderId: z.string(),
  items: z.array(
    z.object({
      orderItemId: z.uuid(),
      sourceLineId: z.string(),
      position: z.number().int().nonnegative(),
      material: z.string(),
      thicknessMm: z.number(),
      widthMm: z.number(),
      lengthMm: z.number(),
      quantity: z.number().int().positive(),
      previousQuantity: z.number().int().positive(),
      rotationAllowed: z.boolean(),
    }),
  ),
});
export type OrderRevision = z.infer<typeof RevisionRow>;

export async function selectRevision(tx: WorkspaceTx, orderId: string, revision: number): Promise<OrderRevision | undefined> {
  const rows = await tx.query(sql`
    select v.status, m.source_order_id as "sourceOrderId", v.items
    from ordering.order_revision v
    join ordering."order" o on o.workspace_id = v.workspace_id and o.id = v.order_id
    join ordering.external_id_map m
      on m.workspace_id = o.workspace_id and m.kind = 'order' and m.internal_id = o.id and m.import_id = o.import_id
    where v.order_id = ${orderId} and v.revision = ${revision}
  `);
  return rows[0] && RevisionRow.parse(rows[0]);
}

/** Records the order approver's decision on a pending revision. False if it was no longer pending. */
export async function decideRevision(
  tx: WorkspaceTx,
  key: { orderId: string; revision: number },
  decision: { status: 'accepted' | 'rejected'; note: string | undefined },
): Promise<boolean> {
  const rows = await tx.query(sql`
    update ordering.order_revision set status = ${decision.status}, decided_at = now(), decision_note = ${decision.note ?? null}
    where order_id = ${key.orderId} and revision = ${key.revision} and status = 'pending_approval'
    returning order_id
  `);
  return rows.length === 1;
}

/** A further revision of an existing order item, numbered as its order's revision. */
export async function insertItemRevision(
  tx: WorkspaceTx,
  orderId: string,
  revision: number,
  item: OrderRevision['items'][number],
): Promise<void> {
  await tx.query(sql`
    insert into ordering.order_item_revision
      (order_item_id, revision, order_id, position, material, thickness_mm, width_mm, length_mm, quantity, rotation_allowed)
    values (${item.orderItemId}, ${revision}, ${orderId}, ${item.position}, ${item.material}, ${item.thicknessMm},
            ${item.widthMm}, ${item.lengthMm}, ${item.quantity}, ${item.rotationAllowed})
  `);
}

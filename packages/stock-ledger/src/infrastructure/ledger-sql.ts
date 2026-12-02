import { sql, type WorkspaceTx } from '@shearpath/platform';
import { z } from 'zod';
import {
  type LineInput,
  LOCATION_TYPES,
  type LocationType,
  OWNERS,
  type Owner,
  type TxnKind,
  type Unit,
  UNITS,
} from '../domain/posting.ts';

// The ledger's SQL (ADR 0018). Every row is parsed with zod; workspace_id comes from the
// transaction's workspace through the column defaults and row-level security.

const IdRow = z.object({ id: z.uuid() });

export const LocationRow = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  type: z.enum(LOCATION_TYPES),
});
export type Location = z.infer<typeof LocationRow>;

export const BalanceRow = z.object({
  itemId: z.uuid(),
  locationId: z.uuid(),
  unit: z.enum(UNITS),
  quantity: z.number().int().nonnegative(),
});
export type Balance = z.infer<typeof BalanceRow>;

export async function insertLocation(
  tx: WorkspaceTx,
  location: { code: string; name: string; type: LocationType },
): Promise<string> {
  const rows = await tx.query(sql`
    insert into ledger.location (code, name, type) values (${location.code}, ${location.name}, ${location.type})
    returning id
  `);
  return IdRow.parse(rows[0]).id;
}

export async function selectLocations(tx: WorkspaceTx): Promise<Location[]> {
  const rows = await tx.query(sql`select id, code, name, type from ledger.location order by code`);
  return z.array(LocationRow).parse(rows);
}

export async function selectLocation(tx: WorkspaceTx, id: string): Promise<Location | undefined> {
  const rows = await tx.query(sql`select id, code, name, type from ledger.location where id = ${id}`);
  return rows[0] && LocationRow.parse(rows[0]);
}

export const StockItemRow = z.object({ id: z.uuid(), unit: z.enum(UNITS), owner: z.enum(OWNERS) });
export type StockItem = z.infer<typeof StockItemRow>;

export async function insertStockItem(tx: WorkspaceTx, unit: Unit, owner: Owner): Promise<string> {
  const rows = await tx.query(sql`insert into ledger.stock_item (unit, owner) values (${unit}, ${owner}) returning id`);
  return IdRow.parse(rows[0]).id;
}

export async function selectStockItem(tx: WorkspaceTx, id: string): Promise<StockItem | undefined> {
  const rows = await tx.query(sql`select id, unit, owner from ledger.stock_item where id = ${id}`);
  return rows[0] && StockItemRow.parse(rows[0]);
}

export async function insertTxn(tx: WorkspaceTx, kind: TxnKind, transferId: string | null = null): Promise<string> {
  const rows = await tx.query(sql`
    insert into ledger.stock_txn (kind, transfer_id) values (${kind}, ${transferId}) returning id
  `);
  return IdRow.parse(rows[0]).id;
}

/** What one item holds at one location; 0 where it never held anything. */
export async function selectBalance(tx: WorkspaceTx, itemId: string, locationId: string): Promise<number> {
  const rows = await tx.query(sql`
    select quantity from ledger.balance where item_id = ${itemId} and location_id = ${locationId}
  `);
  return rows[0] ? z.object({ quantity: z.number().int() }).parse(rows[0]).quantity : 0;
}

/** Appends one line and moves its balance by the same amount, in the caller's transaction. */
export async function appendLine(tx: WorkspaceTx, txnId: string, line: LineInput): Promise<void> {
  await tx.query(sql`
    insert into ledger.stock_line (txn_id, item_id, location_id, quantity)
    values (${txnId}, ${line.itemId}, ${line.locationId}, ${line.quantity})
  `);
  // Update first, insert only for a new balance. An upsert can't be used: PostgreSQL checks the
  // row an INSERT proposes, so `ON CONFLICT DO UPDATE` with a negative quantity fails the
  // non-negative CHECK before it finds the existing row. Two commands creating the same balance at
  // once conflict on its key, which SERIALIZABLE reports as 40001 for the unit of work to retry.
  const moved = await tx.query(sql`
    update ledger.balance set quantity = quantity + ${line.quantity}
    where item_id = ${line.itemId} and location_id = ${line.locationId}
    returning 1
  `);
  if (moved.length === 0) {
    await tx.query(sql`
      insert into ledger.balance (item_id, location_id, quantity)
      values (${line.itemId}, ${line.locationId}, ${line.quantity})
    `);
  }
}

export async function selectBalances(tx: WorkspaceTx, filter: { itemId?: string } = {}): Promise<Balance[]> {
  const rows = await tx.query(sql`
    select b.item_id as "itemId", b.location_id as "locationId", i.unit, b.quantity
    from ledger.balance b
    join ledger.stock_item i on i.workspace_id = b.workspace_id and i.id = b.item_id
    where b.quantity > 0 and (${filter.itemId ?? null}::uuid is null or b.item_id = ${filter.itemId ?? null}::uuid)
    order by b.item_id, b.location_id
  `);
  return z.array(BalanceRow).parse(rows);
}

const HeldRow = z.object({ itemId: z.uuid(), locationId: z.uuid(), code: z.string(), quantity: z.number().int() });
export type Held = z.infer<typeof HeldRow>;

/** Non-zero balances of these items, with each location's code, in one query. */
export async function selectHeld(tx: WorkspaceTx, itemIds: readonly string[]): Promise<Held[]> {
  const rows = await tx.query(sql`
    select b.item_id as "itemId", b.location_id as "locationId", l.code, b.quantity
    from ledger.balance b
    join ledger.location l on l.workspace_id = b.workspace_id and l.id = b.location_id
    where b.quantity > 0 and b.item_id = any(${itemIds}::uuid[])
    order by b.item_id, b.location_id
  `);
  return z.array(HeldRow).parse(rows);
}

/** Balances that differ from the sum of their lines; empty when the ledger reconciles (ADR 0002). */
export async function selectDrift(tx: WorkspaceTx) {
  const rows = await tx.query(sql`
    with replayed as (
      select item_id, location_id, sum(quantity)::int as quantity
      from ledger.stock_line group by item_id, location_id
    )
    select coalesce(b.item_id, r.item_id) as "itemId", coalesce(b.location_id, r.location_id) as "locationId",
           coalesce(b.quantity, 0) as stored, coalesce(r.quantity, 0) as replayed
    from ledger.balance b
    full join replayed r on r.item_id = b.item_id and r.location_id = b.location_id
    where coalesce(b.quantity, 0) <> coalesce(r.quantity, 0)
  `);
  return z
    .array(z.object({ itemId: z.uuid(), locationId: z.uuid(), stored: z.number().int(), replayed: z.number().int() }))
    .parse(rows);
}

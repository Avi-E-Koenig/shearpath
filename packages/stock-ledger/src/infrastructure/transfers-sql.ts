import { sql, type WorkspaceTx } from '@shearpath/platform';
import { z } from 'zod';
import { TRANSFER_STATES, type TransferState } from '../domain/transfer.ts';

// Transfers' SQL (ADR 0018). State changes are conditional on the state the command read, so of
// two racing confirmations at most one changes the row; SERIALIZABLE turns the other into a retry,
// which then sees the new state and is refused.

export const TransferRow = z.object({
  id: z.uuid(),
  itemId: z.uuid(),
  fromLocationId: z.uuid(),
  transitLocationId: z.uuid(),
  toLocationId: z.uuid(),
  quantity: z.number().int().positive(),
  state: z.enum(TRANSFER_STATES),
  receivedQuantity: z.number().int().nonnegative(),
});
export type Transfer = z.infer<typeof TransferRow>;

export async function insertTransfer(
  tx: WorkspaceTx,
  transfer: Pick<Transfer, 'itemId' | 'fromLocationId' | 'transitLocationId' | 'toLocationId' | 'quantity'>,
): Promise<string> {
  const rows = await tx.query(sql`
    insert into ledger.transfer (item_id, from_location_id, transit_location_id, to_location_id, quantity)
    values (${transfer.itemId}, ${transfer.fromLocationId}, ${transfer.transitLocationId}, ${transfer.toLocationId}, ${transfer.quantity})
    returning id
  `);
  return z.object({ id: z.uuid() }).parse(rows[0]).id;
}

export async function selectTransfer(tx: WorkspaceTx, id: string): Promise<Transfer | undefined> {
  const rows = await tx.query(sql`
    select id, item_id as "itemId", from_location_id as "fromLocationId", transit_location_id as "transitLocationId",
           to_location_id as "toLocationId", quantity, state, received_quantity as "receivedQuantity"
    from ledger.transfer where id = ${id}
  `);
  return rows[0] && TransferRow.parse(rows[0]);
}

export async function selectTransfers(tx: WorkspaceTx): Promise<Transfer[]> {
  const rows = await tx.query(sql`
    select id, item_id as "itemId", from_location_id as "fromLocationId", transit_location_id as "transitLocationId",
           to_location_id as "toLocationId", quantity, state, received_quantity as "receivedQuantity"
    from ledger.transfer order by requested_at, id
  `);
  return z.array(TransferRow).parse(rows);
}

/** Marks a requested transfer dispatched. False if it was no longer requested. */
export async function markDispatched(tx: WorkspaceTx, id: string): Promise<boolean> {
  const rows = await tx.query(sql`
    update ledger.transfer set state = 'in_transit', dispatched_at = now()
    where id = ${id} and state = 'requested' returning id
  `);
  return rows.length === 1;
}

/** Adds a receipt, if what was received is unchanged since the command read it. */
export async function addReceipt(
  tx: WorkspaceTx,
  id: string,
  read: { receivedQuantity: number },
  quantity: number,
  state: TransferState,
): Promise<boolean> {
  const rows = await tx.query(sql`
    update ledger.transfer set received_quantity = received_quantity + ${quantity}, state = ${state}
    where id = ${id} and received_quantity = ${read.receivedQuantity} and state <> 'requested'
    returning id
  `);
  return rows.length === 1;
}

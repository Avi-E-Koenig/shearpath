import { DomainRefusal, type WorkspaceTx } from '@shearpath/platform';
import { type Import, type Order, type PlannableItem, selectImport, selectItemsForPlanning, selectOrders } from '../infrastructure/orders-sql.ts';

/** Every order with its status and items, for the order approver's and planner's views. */
export const listOrders = (tx: WorkspaceTx): Promise<Order[]> => selectOrders(tx);

/** An import's status lookup: its counts and each record's outcome and errors (Order Import). */
export async function getImport(tx: WorkspaceTx, importId: string): Promise<Import> {
  const found = await selectImport(tx, importId);
  if (!found) throw new DomainRefusal({ status: 404, code: 'import-not-found', detail: 'no such import' });
  return found;
}

/**
 * Order items as Planning reads them (architecture.md §2): each one's latest revision and its
 * order's status, so Planning plans only accepted demand. Ids that name no order item are left out.
 */
export const itemsForPlanning = (tx: WorkspaceTx, orderItemIds: readonly string[]): Promise<PlannableItem[]> =>
  selectItemsForPlanning(tx, orderItemIds);

/** The orders with this upstream id, from this source system if named: how others find an order by the name people use. */
export const findOrders = (tx: WorkspaceTx, filter: { sourceOrderId: string; sourceSystem?: string }): Promise<Order[]> =>
  selectOrders(tx, filter);

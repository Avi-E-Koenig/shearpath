import { event } from '@shearpath/contracts';
import { DomainRefusal, recordEvent, type WorkspaceTx } from '@shearpath/platform';
import { dispatchRefusal, receiptRefusal, stateAfterReceipt, type TransferState } from '../domain/transfer.ts';
import { selectBalance, selectLocation, selectLocations, selectStockItem } from '../infrastructure/ledger-sql.ts';
import {
  addReceipt,
  insertTransfer,
  markDispatched,
  selectTransfer,
  selectTransfers,
  type Transfer,
} from '../infrastructure/transfers-sql.ts';
import { post } from './ledger.ts';

// Two-sided transfers (ADR 0003): one record, a dispatch and one or more receipts. Each joins the
// caller's unit of work and writes only the ledger's tables and its events.

const notFound = (what: string) => new DomainRefusal({ status: 404, code: `${what}-not-found`, detail: `no such ${what}` });

export interface RequestTransfer {
  readonly itemId: string;
  readonly fromLocationId: string;
  readonly toLocationId: string;
  readonly quantity: number;
}

/** Records a requested move; nothing moves until the dispatcher confirms it left. */
export async function requestTransfer(tx: WorkspaceTx, command: RequestTransfer): Promise<{ transferId: string }> {
  if (!(await selectStockItem(tx, command.itemId))) throw notFound('item');
  const [from, to] = [await selectLocation(tx, command.fromLocationId), await selectLocation(tx, command.toLocationId)];
  if (!from || !to) throw notFound('location');
  if (from.id === to.id) {
    throw new DomainRefusal({ status: 422, code: 'same-location', detail: 'a transfer moves stock between two locations' });
  }
  const transit = (await selectLocations(tx)).filter((location) => location.type === 'in_transit');
  if (transit.length !== 1) {
    throw new DomainRefusal({
      status: 422,
      code: 'no-transit-location',
      detail: `a transfer needs exactly one in-transit location, and this plant has ${transit.length}`,
    });
  }
  const transferId = await insertTransfer(tx, {
    itemId: command.itemId,
    fromLocationId: from.id,
    transitLocationId: transit[0]!.id,
    toLocationId: to.id,
    quantity: command.quantity,
  });
  return { transferId };
}

/**
 * The sending side's confirmation: the whole quantity moves from the source to in transit.
 * Inventory's lots leave only through Inventory's issue against a reservation, which passes
 * `viaInventory`; the ledger's own callers can't dispatch them.
 */
export async function dispatch(
  tx: WorkspaceTx,
  command: { transferId: string },
  { viaInventory = false }: { viaInventory?: boolean } = {},
): Promise<Transfer> {
  const transfer = await selectTransfer(tx, command.transferId);
  if (!transfer) throw notFound('transfer');
  const item = await selectStockItem(tx, transfer.itemId);
  if (item!.owner === 'inventory' && !viaInventory) {
    throw new DomainRefusal({
      status: 409,
      code: 'issue-through-inventory',
      detail: 'raw material leaves the warehouse only by issuing a reservation',
    });
  }
  const refusal = dispatchRefusal(transfer);
  if (refusal) throw new DomainRefusal(refusal);
  const available = await selectBalance(tx, transfer.itemId, transfer.fromLocationId);
  if (available < transfer.quantity) {
    throw new DomainRefusal({
      status: 409,
      code: 'insufficient-stock',
      detail: `${transfer.quantity} to send, but the source holds ${available}`,
    });
  }

  if (!(await markDispatched(tx, transfer.id))) throw new DomainRefusal(dispatchRefusal({ ...transfer, state: 'in_transit' })!);
  await post(
    tx,
    'transfer',
    [
      { itemId: transfer.itemId, locationId: transfer.fromLocationId, quantity: -transfer.quantity },
      { itemId: transfer.itemId, locationId: transfer.transitLocationId, quantity: transfer.quantity },
    ],
    { transferId: transfer.id },
  );
  await recordEvent(
    tx,
    event('TransferDispatched', 1, {
      transferId: transfer.id,
      itemId: transfer.itemId,
      fromLocationId: transfer.fromLocationId,
      toLocationId: transfer.toLocationId,
      quantity: transfer.quantity,
    }),
  );
  return { ...transfer, state: 'in_transit' };
}

/** The receiving side's confirmation of `quantity`: that part moves from in transit to the destination. */
export async function receive(
  tx: WorkspaceTx,
  command: { transferId: string; quantity: number },
): Promise<{ state: TransferState; receivedQuantity: number }> {
  const transfer = await selectTransfer(tx, command.transferId);
  if (!transfer) throw notFound('transfer');
  const refusal = receiptRefusal(transfer, command.quantity);
  if (refusal) throw new DomainRefusal(refusal);

  const state = stateAfterReceipt(transfer, command.quantity);
  if (!(await addReceipt(tx, transfer.id, transfer, command.quantity, state))) {
    throw new DomainRefusal({ status: 409, code: 'receipt-conflict', detail: 'another receipt changed this transfer; retry' });
  }
  await post(
    tx,
    'transfer',
    [
      { itemId: transfer.itemId, locationId: transfer.transitLocationId, quantity: -command.quantity },
      { itemId: transfer.itemId, locationId: transfer.toLocationId, quantity: command.quantity },
    ],
    { transferId: transfer.id },
  );
  const receivedQuantity = transfer.receivedQuantity + command.quantity;
  await recordEvent(
    tx,
    event('TransferReceived', 1, {
      transferId: transfer.id,
      quantity: command.quantity,
      receivedQuantity,
      arrived: state === 'arrived',
    }),
  );
  return { state, receivedQuantity };
}

export const findTransfer = (tx: WorkspaceTx, id: string): Promise<Transfer | undefined> => selectTransfer(tx, id);
export const listTransfers = (tx: WorkspaceTx): Promise<Transfer[]> => selectTransfers(tx);

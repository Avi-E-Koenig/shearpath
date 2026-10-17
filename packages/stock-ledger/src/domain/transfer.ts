import type { Refusal } from '@shearpath/platform';

// Two-sided transfers (ADR 0003, Two-Sided Transfer), with no I/O: what a transfer in a given
// state may do next.

export const TRANSFER_STATES = ['requested', 'in_transit', 'partially_arrived', 'arrived'] as const;
export type TransferState = (typeof TRANSFER_STATES)[number];

export interface TransferStock {
  readonly state: TransferState;
  readonly quantity: number;
  readonly receivedQuantity: number;
}

/** What is still in transit: dispatched and not yet confirmed received. */
export const inTransit = (transfer: TransferStock): number =>
  transfer.state === 'requested' ? 0 : transfer.quantity - transfer.receivedQuantity;

/** Why the transfer can't be dispatched now, or undefined. Dispatch happens once. */
export function dispatchRefusal(transfer: TransferStock): Refusal | undefined {
  if (transfer.state !== 'requested') {
    return { status: 409, code: 'transfer-already-dispatched', detail: 'this transfer has already left' };
  }
  return undefined;
}

/** Why `quantity` can't be received now, or undefined. Receipts never exceed what is in transit. */
export function receiptRefusal(transfer: TransferStock, quantity: number): Refusal | undefined {
  if (transfer.state === 'requested') {
    return { status: 409, code: 'transfer-not-dispatched', detail: 'nothing has left yet, so nothing can arrive' };
  }
  const remaining = inTransit(transfer);
  if (quantity > remaining) {
    return {
      status: 422,
      code: 'receipt-exceeds-transit',
      detail: `${quantity} received, but only ${remaining} ${remaining === 1 ? 'is' : 'are'} in transit`,
    };
  }
  return undefined;
}

/** The state after a receipt of `quantity`: arrived once everything dispatched is received. */
export function stateAfterReceipt(transfer: TransferStock, quantity: number): TransferState {
  return transfer.receivedQuantity + quantity === transfer.quantity ? 'arrived' : 'partially_arrived';
}

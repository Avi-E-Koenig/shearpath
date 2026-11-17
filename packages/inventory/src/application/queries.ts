import type { WorkspaceTx } from '@shearpath/platform';
import { freeSheets } from '../domain/free-quantity.ts';
import { type Lot, type Reservation, selectLot, selectLots, selectReservation } from '../infrastructure/lots-sql.ts';

/** Every lot with its free quantity, for the warehouse and planner views. */
export async function listLots(tx: WorkspaceTx): Promise<(Lot & { free: number })[]> {
  return (await selectLots(tx)).map((lot) => ({ ...lot, free: freeSheets(lot) }));
}

/** One lot with its free quantity, or undefined if there is no such lot. */
export async function getLot(tx: WorkspaceTx, lotId: string): Promise<(Lot & { free: number }) | undefined> {
  const lot = await selectLot(tx, lotId);
  return lot && { ...lot, free: freeSheets(lot) };
}

/** One reservation, with the transfer that took its sheets once it is issued. */
export const getReservation = (tx: WorkspaceTx, reservationId: string): Promise<Reservation | undefined> =>
  selectReservation(tx, reservationId);

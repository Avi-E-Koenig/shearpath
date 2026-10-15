import type { Refusal } from '@shearpath/platform';

// Inventory's rules (Reservation, ADR 0004), with no I/O.

/** A lot's sheets: what it holds and what active reservations have claimed. */
export interface LotStock {
  readonly onHand: number;
  readonly reserved: number;
}

/** Free quantity: usable sheets minus everything reserved. */
export const freeSheets = (lot: LotStock): number => lot.onHand - lot.reserved;

/** Why `sheets` can't be reserved from `lot` now, or undefined if they can. */
export function reservationRefusal(lot: LotStock, sheets: number): Refusal | undefined {
  const free = freeSheets(lot);
  if (sheets > free) {
    return {
      status: 409,
      code: 'insufficient-free-stock',
      detail: `asked for ${sheets} sheet${sheets === 1 ? '' : 's'}, but only ${free} ${free === 1 ? 'is' : 'are'} free`,
    };
  }
  return undefined;
}

// The rows of the ledger's long lists (#253): what each balance and transfer shows, in the order
// the grid shows them until the user sorts.
import type { Schemas } from '../api/client';
import { codeOf, type Location, type Lot, shortId } from '../plant';

type Balance = Schemas['BalanceList'][number];
type Transfer = Schemas['TransferList'][number];

/** A short item name: a lot's sheets by their size, or a part group by its id. */
export const sheetName = (lot: Lot) => `${lot.material} ${lot.thicknessMm} mm ${lot.widthMm}×${lot.lengthMm}`;

export type BalanceRow = { id: string; item: string; location: string; quantity: number; unit: string };

/** Balances by location, then item, each named for reading. */
export function balanceRows(balances: readonly Balance[], lots: readonly Lot[] | undefined, locations: readonly Location[] | undefined): BalanceRow[] {
  const lotOf = new Map((lots ?? []).map((lot) => [lot.stockItemId, lot]));
  return balances
    .map((balance) => {
      const lot = lotOf.get(balance.itemId);
      return {
        id: `${balance.itemId}@${balance.locationId}`,
        item: lot ? sheetName(lot) : `parts ${shortId(balance.itemId)}`,
        location: codeOf(locations, balance.locationId),
        quantity: balance.quantity,
        unit: balance.unit,
      };
    })
    .sort((a, b) => a.location.localeCompare(b.location) || a.item.localeCompare(b.item) || a.id.localeCompare(b.id));
}

export type TransferRow = Transfer & { from: string; to: string };

/** Transfers newest first: the api lists them in the order they were requested. */
export function transferRows(transfers: readonly Transfer[], locations: readonly Location[] | undefined): TransferRow[] {
  return transfers
    .map((transfer) => ({ ...transfer, from: codeOf(locations, transfer.fromLocationId), to: codeOf(locations, transfer.toLocationId) }))
    .reverse();
}

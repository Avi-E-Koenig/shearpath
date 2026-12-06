import { describe, expect, it } from 'vitest';
import type { Location, Lot } from '../plant';
import { balanceRows, transferRows } from './rows';

const place = (id: string, code: string): Location => ({ id, code, name: code, type: 'station_input' });
const locations = [place('l-b', 'rack-b'), place('l-a', 'guillotine-in'), place('l-c', 'folding-in')];
const lot = (stockItemId: string, widthMm: number): Lot => ({
  id: `lot-${stockItemId}`,
  stockItemId,
  locationId: 'l-b',
  material: 'aluminium',
  thicknessMm: 2,
  widthMm,
  lengthMm: 1500,
  onHand: 1,
  reserved: 0,
  free: 1,
});

describe('the ledger lists in the grid (#253)', () => {
  it('shows balances by location, then item, each named for reading', () => {
    const rows = balanceRows(
      [
        { itemId: 'parts-9999-0000', locationId: 'l-a', unit: 'pieces', quantity: 8 },
        { itemId: 'sheet-2', locationId: 'l-b', unit: 'sheets', quantity: 4 },
        { itemId: 'sheet-1', locationId: 'l-b', unit: 'sheets', quantity: 3 },
        { itemId: 'parts-1111-0000', locationId: 'l-c', unit: 'pieces', quantity: 2 },
      ],
      [lot('sheet-1', 1250), lot('sheet-2', 1000)],
      locations,
    );
    expect(rows.map((row) => [row.location, row.item, `${row.quantity} ${row.unit}`])).toEqual([
      ['folding-in', 'parts parts-11', '2 pieces'],
      ['guillotine-in', 'parts parts-99', '8 pieces'],
      ['rack-b', 'aluminium 2 mm 1000×1500', '4 sheets'],
      ['rack-b', 'aluminium 2 mm 1250×1500', '3 sheets'],
    ]);
    expect(new Set(rows.map((row) => row.id)).size).toBe(4);
  });

  it('shows transfers newest first, with their locations by code', () => {
    const transfer = (id: string, from: string, to: string) => ({
      id,
      itemId: 'sheet-1',
      fromLocationId: from,
      transitLocationId: 'transit',
      toLocationId: to,
      quantity: 2,
      state: 'in_transit' as const,
      receivedQuantity: 0,
    });
    const requested = [transfer('first', 'l-b', 'l-a'), transfer('second', 'l-a', 'l-c')];
    const rows = transferRows(requested, locations);
    expect(rows.map((row) => [row.id, row.from, row.to])).toEqual([
      ['second', 'guillotine-in', 'folding-in'],
      ['first', 'rack-b', 'guillotine-in'],
    ]);
    expect(requested.map((row) => row.id)).toEqual(['first', 'second']);
  });
});

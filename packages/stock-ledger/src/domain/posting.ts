// The ledger's own rules (ADR 0002), with no I/O.

export const LOCATION_TYPES = [
  'warehouse',
  'station_input',
  'station_output',
  'in_transit',
  'remnant_storage',
  'scrap',
  'finished_goods',
] as const;
export type LocationType = (typeof LOCATION_TYPES)[number];

/** Every quantity's unit (Typed Quantity). An item counts in exactly one. */
export const UNITS = ['sheets', 'pieces', 'strips'] as const;
export type Unit = (typeof UNITS)[number];

/** The context that owns an item's stock: Inventory's lots, Production's part groups and scrap. */
export const OWNERS = ['inventory', 'production'] as const;
export type Owner = (typeof OWNERS)[number];

/** `split`: one item's quantity divided between other items at the same location; it nets to zero there. */
export const TXN_KINDS = ['opening', 'transfer', 'consume', 'produce', 'scrap', 'correction', 'split'] as const;
export type TxnKind = (typeof TXN_KINDS)[number];

/** One signed movement: `quantity` of an item, in its unit, into (+) or out of (−) a location. */
export interface LineInput {
  readonly itemId: string;
  readonly locationId: string;
  readonly quantity: number;
}

/** A posting the ledger refuses before it touches the database: a bug in the caller, not a business refusal. */
export class InvalidPosting extends Error {
  constructor(reason: string) {
    super(`invalid posting: ${reason}`);
    this.name = 'InvalidPosting';
  }
}

/** Checks a posting's lines: at least one, each a non-zero whole quantity, no item and location twice. */
export function checkLines(lines: readonly LineInput[]): void {
  if (lines.length === 0) throw new InvalidPosting('a transaction needs at least one line');
  const seen = new Set<string>();
  for (const line of lines) {
    if (!Number.isInteger(line.quantity) || line.quantity === 0) {
      throw new InvalidPosting(`quantity must be a non-zero whole number, got ${line.quantity}`);
    }
    const key = `${line.itemId}@${line.locationId}`;
    if (seen.has(key)) throw new InvalidPosting(`item ${line.itemId} appears twice at location ${line.locationId}`);
    seen.add(key);
  }
}

/** A split moves nothing: at each location its lines net to zero. */
export function checkSplit(lines: readonly LineInput[]): void {
  const net = new Map<string, number>();
  for (const line of lines) net.set(line.locationId, (net.get(line.locationId) ?? 0) + line.quantity);
  for (const [locationId, quantity] of net) {
    if (quantity !== 0) throw new InvalidPosting(`a split must net to zero at each location; ${locationId} nets ${quantity}`);
  }
}

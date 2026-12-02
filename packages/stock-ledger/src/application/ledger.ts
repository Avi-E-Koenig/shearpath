import type { WorkspaceTx } from '@shearpath/platform';
import { checkLines, checkSplit, type LineInput, type LocationType, type Owner, type TxnKind, type Unit } from '../domain/posting.ts';
import {
  appendLine,
  type Balance,
  insertLocation,
  insertStockItem,
  insertTxn,
  type Location,
  selectBalances,
  selectHeld,
  selectDrift,
  selectLocation,
  selectLocations,
} from '../infrastructure/ledger-sql.ts';

// The ledger's published operations. Each joins the caller's unit of work (ADR 0011): it writes
// only the ledger's tables, and never opens, commits or retries a transaction of its own.

/** A balance would go below zero: the caller checked the wrong number. A bug, not a refusal. */
export class NegativeBalance extends Error {
  constructor(options: { cause: unknown }) {
    super('the posting would take a balance below zero', options);
    this.name = 'NegativeBalance';
  }
}

export const createLocation = (tx: WorkspaceTx, location: { code: string; name: string; type: LocationType }) =>
  insertLocation(tx, location);

export const findLocation = (tx: WorkspaceTx, id: string): Promise<Location | undefined> => selectLocation(tx, id);

export const listLocations = (tx: WorkspaceTx): Promise<Location[]> => selectLocations(tx);

/** A new thing to count, in one unit for life and owned by one context: a lot's sheets, a part group's pieces. */
export const createStockItem = (tx: WorkspaceTx, unit: Unit, owner: Owner) => insertStockItem(tx, unit, owner);

/**
 * Posts one business transaction: its lines, and the balances they move, all in the caller's
 * transaction. Nothing posted is ever changed (ADR 0002). Returns the transaction's id.
 */
export async function post(
  tx: WorkspaceTx,
  kind: TxnKind,
  lines: readonly LineInput[],
  { transferId }: { transferId?: string } = {},
): Promise<string> {
  checkLines(lines);
  if (kind === 'split') checkSplit(lines);
  const txnId = await insertTxn(tx, kind, transferId ?? null);
  for (const line of lines) {
    try {
      await appendLine(tx, txnId, line);
    } catch (error) {
      if ((error as { constraint?: string }).constraint === 'balance_quantity_check') throw new NegativeBalance({ cause: error });
      throw error;
    }
  }
  return txnId;
}

/** Non-zero balances, optionally of one item. */
export const balances = (tx: WorkspaceTx, filter?: { itemId?: string }): Promise<Balance[]> => selectBalances(tx, filter);

/** Where these items are: their non-zero balances with each location's code, grouped by item, in one read. */
export async function heldAt(tx: WorkspaceTx, itemIds: readonly string[]): Promise<Map<string, { locationId: string; code: string; quantity: number }[]>> {
  const held = new Map<string, { locationId: string; code: string; quantity: number }[]>(itemIds.map((id) => [id, []]));
  for (const { itemId, ...place } of await selectHeld(tx, itemIds)) held.get(itemId)!.push(place);
  return held;
}

/** Balances that don't match a replay of their lines. Empty means the ledger reconciles. */
export const drift = (tx: WorkspaceTx) => selectDrift(tx);

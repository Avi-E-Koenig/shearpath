import type { WorkspaceTx } from '@shearpath/platform';
import { freeSheets } from '../domain/free-quantity.ts';
import { type Lot, selectLots } from '../infrastructure/lots-sql.ts';

/** Every lot with its free quantity, for the warehouse and planner views. */
export async function listLots(tx: WorkspaceTx): Promise<(Lot & { free: number })[]> {
  return (await selectLots(tx)).map((lot) => ({ ...lot, free: freeSheets(lot) }));
}

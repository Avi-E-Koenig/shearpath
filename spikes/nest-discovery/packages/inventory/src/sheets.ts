import { z } from 'zod';
import { Sheet } from '@spike/contracts';
import type { WorkspaceTx } from '@spike/platform';

/** Row-level security limits the rows to the transaction's workspace. */
export async function listSheets(tx: WorkspaceTx): Promise<Sheet[]> {
  const rows = await tx`
    select id, material, quantity
    from inventory.sheet
    order by material, id
  `;
  return z.array(Sheet).parse(rows);
}

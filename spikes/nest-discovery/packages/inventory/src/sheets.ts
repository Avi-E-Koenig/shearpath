import { z } from 'zod';
import type { WorkspaceTx } from '@spike/platform';

export const Sheet = z.object({
  id: z.uuid(),
  material: z.string(),
  quantity: z.number().int().nonnegative(),
});
export type Sheet = z.infer<typeof Sheet>;

/** Row-level security limits the rows to the transaction's workspace. */
export async function listSheets(tx: WorkspaceTx): Promise<Sheet[]> {
  const rows = await tx`
    select id, material, quantity
    from inventory.sheet
    order by material, id
  `;
  return z.array(Sheet).parse(rows);
}

// Planning's rules for release A's work orders (Work Order, Route). Pure, no I/O.
import type { Operation as OperationSchema, RouteName as RouteNameSchema } from '@shearpath/contracts';
import type { z } from 'zod';

// The names come from contracts, the one source for the REST and event shapes; the migration's
// CHECK on the stored route repeats them, as SQL must.
export type Operation = z.infer<typeof OperationSchema>;
export type RouteName = z.infer<typeof RouteNameSchema>;

/** The routes the demo plant offers: cut only, or cut then fold (Two-Order Guillotine Scenario). */
export const ROUTES = {
  cut: ['cut'],
  'cut-fold': ['cut', 'fold'],
} as const satisfies Record<RouteName, readonly Operation[]>;

/** Why an order item can't be cut from a lot's sheets, or undefined if it can. */
export function materialMismatch(
  lot: { readonly material: string; readonly thicknessMm: number },
  item: { readonly material: string; readonly thicknessMm: number },
): string | undefined {
  if (lot.material !== item.material) return `the lot is ${lot.material}, the item ${item.material}`;
  if (lot.thicknessMm !== item.thicknessMm) return `the lot is ${lot.thicknessMm} mm thick, the item ${item.thicknessMm} mm`;
  return undefined;
}

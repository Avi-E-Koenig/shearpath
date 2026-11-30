// Planning's rules for release A's work orders (Work Order, Route). Pure, no I/O.

export type Operation = 'cut' | 'fold';

/** The routes the demo plant offers: cut only, or cut then fold (Two-Order Guillotine Scenario). */
export const ROUTES = {
  cut: ['cut'],
  'cut-fold': ['cut', 'fold'],
} as const satisfies Record<string, readonly Operation[]>;
export type RouteName = keyof typeof ROUTES;

/** Why an order item can't be cut from a lot's sheets, or undefined if it can. */
export function materialMismatch(
  lot: { readonly material: string; readonly thicknessMm: number },
  item: { readonly material: string; readonly thicknessMm: number },
): string | undefined {
  if (lot.material !== item.material) return `the lot is ${lot.material}, the item ${item.material}`;
  if (lot.thicknessMm !== item.thicknessMm) return `the lot is ${lot.thicknessMm} mm thick, the item ${item.thicknessMm} mm`;
  return undefined;
}

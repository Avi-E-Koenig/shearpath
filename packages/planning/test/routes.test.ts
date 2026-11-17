import { describe, expect, it } from 'vitest';
import { materialMismatch, ROUTES } from '../src/domain/routes.ts';

describe('work order routes and material (Work Order, Route)', () => {
  it("offers the demo plant's routes: cut only, or cut then fold", () => {
    expect(ROUTES).toEqual({ cut: ['cut'], 'cut-fold': ['cut', 'fold'] });
  });

  it('cuts an item only from a lot of its material and thickness', () => {
    const lot = { material: 'aluminium', thicknessMm: 2 };
    expect(materialMismatch(lot, { material: 'aluminium', thicknessMm: 2 })).toBeUndefined();
    expect(materialMismatch(lot, { material: 'steel', thicknessMm: 2 })).toBe('the lot is aluminium, the item steel');
    expect(materialMismatch(lot, { material: 'aluminium', thicknessMm: 3 })).toBe('the lot is 2 mm thick, the item 3 mm');
  });
});

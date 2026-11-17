import { describe, expect, it } from 'vitest';
import { cutReportMismatches, type CutPlan } from '../src/domain/cut-report.ts';

// The Two-Order Guillotine Scenario's cut: 2 sheets, 8 panels, 6 blanks, one 1000 × 100 mm strip.
const plan: CutPlan = {
  sheets: 2,
  workOrders: [
    { workOrderId: 'panels', quantity: 8 },
    { workOrderId: 'blanks', quantity: 6 },
  ],
  scrapStrips: [{ widthMm: 1000, lengthMm: 100 }],
};
const asPlanned = {
  sheetsConsumed: 2,
  parts: [
    { workOrderId: 'blanks', quantity: 6 },
    { workOrderId: 'panels', quantity: 8 },
  ],
  scrapStrips: 1,
};

describe('a cut report against its plan (release A: exactly as planned)', () => {
  it('accepts the cut that went as planned, in any order of work orders', () => {
    expect(cutReportMismatches(plan, asPlanned)).toEqual([]);
  });

  it('refuses a shortfall, a surplus and another sheet or strip count', () => {
    expect(
      cutReportMismatches(plan, {
        sheetsConsumed: 3,
        parts: [
          { workOrderId: 'panels', quantity: 7 },
          { workOrderId: 'blanks', quantity: 7 },
        ],
        scrapStrips: 2,
      }),
    ).toEqual([
      '3 sheets consumed, the layout uses 2',
      'work order panels: 7 parts reported, 8 planned',
      'work order blanks: 7 parts reported, 6 planned',
      '2 scrap strips reported, the layout leaves 1',
    ]);
  });

  it('refuses a missing, repeated or foreign work order', () => {
    expect(
      cutReportMismatches(plan, {
        ...asPlanned,
        parts: [
          { workOrderId: 'panels', quantity: 8 },
          { workOrderId: 'panels', quantity: 8 },
          { workOrderId: 'other', quantity: 1 },
        ],
      }),
    ).toEqual(['work order panels is reported twice', 'work order blanks is missing: 6 planned', 'work order other is not in this cutting job']);
  });
});

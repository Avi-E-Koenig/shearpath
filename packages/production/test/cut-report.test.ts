import { readFileSync } from 'node:fs';
import { parseCertificate, validateLayout } from '@shearpath/solver-adapter';
import { describe, expect, it } from 'vitest';
import { cutPlan, cutReportMismatches, type CutPlan } from '../src/domain/cut-report.ts';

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

describe('the cut plan of a trimmed layout (#123)', () => {
  // PackingSolver's layout of the demo with a 3 mm kerf and a 10 mm edge trim, as validation lays it out.
  const certificate = readFileSync(new URL('../../solver-adapter/test/fixtures/two-order-kerf-3-trim-10.csv', import.meta.url), 'utf8');
  const validation = validateLayout(
    {
      sheet: { widthMm: 1000, lengthMm: 1500, count: 10 },
      items: [
        { id: 'panels', widthMm: 500, lengthMm: 500, quantity: 8, rotationAllowed: true },
        { id: 'blanks', widthMm: 300, lengthMm: 500, quantity: 6, rotationAllowed: true },
      ],
      stages: 3,
      kerfMm: 3,
      edgeTrimMm: 10,
    },
    parseCertificate(certificate),
  );
  if (!validation.ok) throw new Error(validation.problems.join('; '));
  const trimmed = cutPlan(validation.layout.sheets, plan.workOrders);

  it('scraps each trimmed edge as a strip of its own, beside the offcuts: 4 per sheet, 26 on 4 sheets', () => {
    expect(trimmed.sheets).toBe(4);
    // Sheets 1–2 leave 3 offcuts each, sheets 3–4 two; the kerf is dust, never a strip.
    expect(trimmed.scrapStrips).toHaveLength(4 * 4 + 3 + 3 + 2 + 2);
    expect(trimmed.scrapStrips.slice(0, 4)).toEqual([
      { widthMm: 1000, lengthMm: 10 },
      { widthMm: 1000, lengthMm: 10 },
      { widthMm: 10, lengthMm: 1480 },
      { widthMm: 10, lengthMm: 1480 },
    ]);
  });

  it('takes the report that counts the trim strips, and refuses one that counts only the offcuts', () => {
    const report = { sheetsConsumed: 4, parts: asPlanned.parts, scrapStrips: 26 };
    expect(cutReportMismatches(trimmed, report)).toEqual([]);
    expect(cutReportMismatches(trimmed, { ...report, scrapStrips: 10 })).toEqual(['10 scrap strips reported, the layout leaves 26']);
  });
});

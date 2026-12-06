import { describe, expect, it } from 'vitest';
import { type LayoutInstance, precomputedLayout, validateLayout } from '../src/index.ts';

// The demo job as Planning builds it: its own item ids, in the order the planner listed them.
const demoJob: LayoutInstance = {
  sheet: { widthMm: 1000, lengthMm: 1500, count: 10 },
  items: [
    { id: 'blank-item', widthMm: 300, lengthMm: 500, quantity: 6, rotationAllowed: true },
    { id: 'panel-item', widthMm: 500, lengthMm: 500, quantity: 8, rotationAllowed: true },
  ],
  stages: 3,
  kerfMm: 0,
  edgeTrimMm: 0,
};
const zeroCuts = { kerfMm: 0, edgeTrimMm: 0 };

describe('the precomputed demo layout (ADR 0009)', () => {
  it("answers the demo job with PackingSolver's pinned layout, in the job's own item order, and it validates", () => {
    const found = precomputedLayout(demoJob, zeroCuts);
    expect(found?.solverCommit).toBe('43e3071eb34a06451f9823452b581f77d537359e');
    const result = validateLayout(demoJob, found!.certificate);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ids = result.layout.sheets.map((sheet) => sheet.placements.map((p) => p.itemId).sort());
    expect(ids).toEqual([Array(6).fill('panel-item'), [...Array(6).fill('blank-item'), 'panel-item', 'panel-item']]);
  });

  it('matches demand given the other way round; a fixed orientation is then for validation to judge', () => {
    const [blank, panel] = demoJob.items as [LayoutInstance['items'][number], LayoutInstance['items'][number]];
    const turned = { ...demoJob, items: [{ ...blank, widthMm: 500, lengthMm: 300 }, panel] };
    expect(validateLayout(turned, precomputedLayout(turned, zeroCuts)!.certificate).ok).toBe(true);
    const fixed = { ...demoJob, items: [{ ...blank, rotationAllowed: false }, panel] };
    const result = validateLayout(fixed, precomputedLayout(fixed, zeroCuts)!.certificate);
    expect(result.ok).toBe(false);
  });

  it('has nothing for any other job: other demand, sheet, stages or cuts', () => {
    const [blank, panel] = demoJob.items as [LayoutInstance['items'][number], LayoutInstance['items'][number]];
    expect(precomputedLayout({ ...demoJob, items: [blank, { ...panel, quantity: 6 }] }, zeroCuts)).toBeUndefined();
    expect(precomputedLayout({ ...demoJob, items: [blank, panel, { ...panel, id: 'third' }] }, zeroCuts)).toBeUndefined();
    expect(precomputedLayout({ ...demoJob, sheet: { ...demoJob.sheet, lengthMm: 1400 } }, zeroCuts)).toBeUndefined();
    expect(precomputedLayout({ ...demoJob, stages: 2 }, zeroCuts)).toBeUndefined();
    expect(precomputedLayout(demoJob, { kerfMm: 3, edgeTrimMm: 0 })).toBeUndefined();
  });
});

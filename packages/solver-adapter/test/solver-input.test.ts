import { describe, expect, it } from 'vitest';
import { expectedSheets, solverInput, type SolverInstance } from '../src/index.ts';

// The two-order demo, as a solve job snapshots it.
const demo: SolverInstance = {
  sheet: { widthMm: 1000, lengthMm: 1500, count: 10 },
  items: [
    { id: 'panels', widthMm: 500, lengthMm: 500, quantity: 8, rotationAllowed: true },
    { id: 'blanks', widthMm: 300, lengthMm: 500, quantity: 6, rotationAllowed: false },
  ],
  stages: 3,
  kerfMm: 0,
  edgeTrimMm: 0,
  firstCut: 'any',
};

describe("the solver's input", () => {
  it('writes the items and sheets in tenths of a millimetre, in the instance’s item order, with rotation', () => {
    const { items, bins } = solverInput(demo);
    expect(items).toBe('ID,WIDTH,HEIGHT,COPIES,ORIENTED\n0,5000,5000,8,0\n1,3000,5000,6,1\n');
    expect(bins).toBe('ID,WIDTH,HEIGHT,COPIES\n0,10000,15000,10\n');
    expect(() => solverInput({ ...demo, sheet: { ...demo.sheet, widthMm: 1000.05 } })).toThrow(/finer than/);
  });

  it('passes the profile’s stages and first cut, and refuses kerf or trim validation can’t check', () => {
    const { args } = solverInput({ ...demo, firstCut: 'vertical' });
    const value = (flag: string) => args[args.indexOf(flag) + 1];
    expect([value('--objective'), value('--number-of-stages'), value('--first-stage-orientation')]).toEqual(['bin-packing', '3', 'vertical']);
    expect(() => solverInput({ ...demo, kerfMm: 3 })).toThrow(/not supported/);
    expect(() => solverInput({ ...demo, edgeTrimMm: 10 })).toThrow(/not supported/);
  });

  it('expects sheets from the part area: the demo needs 1.93', () => {
    expect(expectedSheets(demo)).toBeCloseTo(2.9 / 1.5);
  });
});

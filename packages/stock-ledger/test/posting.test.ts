import { describe, expect, it } from 'vitest';
import { checkLines, InvalidPosting } from '../src/domain/posting.ts';

const line = (itemId: string, locationId: string, quantity: number) => ({ itemId, locationId, quantity });

describe('posting rules (ADR 0002)', () => {
  it('accepts signed whole quantities, one line per item and location', () => {
    expect(() => checkLines([line('i', 'a', -2), line('i', 'b', 2)])).not.toThrow();
  });

  it('refuses an empty posting, a zero or fractional quantity, and the same item twice at one location', () => {
    expect(() => checkLines([])).toThrow(InvalidPosting);
    expect(() => checkLines([line('i', 'a', 0)])).toThrow(/non-zero whole number/);
    expect(() => checkLines([line('i', 'a', 1.5)])).toThrow(/non-zero whole number/);
    expect(() => checkLines([line('i', 'a', 1), line('i', 'a', 2)])).toThrow(/appears twice/);
  });
});

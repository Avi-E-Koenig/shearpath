import { describe, expect, it } from 'vitest';
import { matchesSearch } from './search';

describe('matchesSearch', () => {
  const row = ['parts 1a2b3c4d', 'guillotine-out', '8 pieces'];

  it('matches everything when the search is empty', () => {
    expect(matchesSearch(row, '')).toBe(true);
    expect(matchesSearch(row, '   ')).toBe(true);
  });

  it('matches a word in any field, ignoring case', () => {
    expect(matchesSearch(row, 'GUILLOTINE')).toBe(true);
    expect(matchesSearch(row, 'pieces')).toBe(true);
  });

  it('needs every word, each in some field', () => {
    expect(matchesSearch(row, 'parts 1a2b3c4d guillotine-out')).toBe(true);
    expect(matchesSearch(row, 'parts folding-in')).toBe(false);
  });
});

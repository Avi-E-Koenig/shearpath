import { describe, expect, it } from 'vitest';
import { failureText, solveSettings } from '../src/domain/solve.ts';

describe('solve settings (Quiet-Period Stop)', () => {
  it('fills in the defaults by mode: a minute for an interactive solve, ten for a background one', () => {
    expect(solveSettings({})).toEqual({ mode: 'interactive', stopMethod: 'auto', timeLimitSeconds: 60 });
    expect(solveSettings({ mode: 'background' })).toEqual({ mode: 'background', stopMethod: 'auto', timeLimitSeconds: 600 });
  });

  it('keeps what the planner asked for', () => {
    expect(solveSettings({ mode: 'background', stopMethod: 'fixed', timeLimitSeconds: 30 })).toEqual({
      mode: 'background',
      stopMethod: 'fixed',
      timeLimitSeconds: 30,
    });
  });
});

describe('a solve failure’s text', () => {
  it('is kept whole up to 2000 characters, and cut to 2000 with an ellipsis beyond', () => {
    expect(failureText('no valid layout: 1 part missing')).toBe('no valid layout: 1 part missing');
    const long = failureText('x'.repeat(2500));
    expect(long).toHaveLength(2000);
    expect(long.endsWith('…')).toBe(true);
  });
});

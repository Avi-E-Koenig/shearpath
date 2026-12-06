import { describe, expect, it } from 'vitest';
import { failureText, settingsConflict, solveSettings } from '../src/domain/solve.ts';

describe('solve settings (Quiet-Period Stop)', () => {
  it('fills in the defaults, and leaves the cap to the job’s size unless the planner set one', () => {
    expect(solveSettings({})).toEqual({ mode: 'interactive', stopMethod: 'auto' });
    expect(solveSettings({ mode: 'background' })).toEqual({ mode: 'background', stopMethod: 'auto' });
  });

  it('keeps what the planner asked for', () => {
    expect(solveSettings({ mode: 'background', stopMethod: 'fixed', timeLimitSeconds: 30 })).toEqual({
      mode: 'background',
      stopMethod: 'fixed',
      timeLimitSeconds: 30,
    });
    expect(solveSettings({ minimumSeconds: 0 })).toEqual({ mode: 'interactive', stopMethod: 'auto', minimumSeconds: 0 });
  });

  it('refuses a minimum run with no auto stop, or longer than the time limit', () => {
    expect(settingsConflict(solveSettings({ minimumSeconds: 120, timeLimitSeconds: 120 }))).toBeUndefined();
    expect(settingsConflict(solveSettings({ stopMethod: 'quiet', timeLimitSeconds: 30 }))).toBeUndefined();
    expect(settingsConflict(solveSettings({ stopMethod: 'quiet', minimumSeconds: 10 }))).toMatch(/quiet has no minimum run/);
    expect(settingsConflict(solveSettings({ stopMethod: 'fixed', minimumSeconds: 0 }))).toMatch(/fixed has no minimum run/);
    expect(settingsConflict(solveSettings({ minimumSeconds: 121, timeLimitSeconds: 120 }))).toMatch(/longer than the time limit/);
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

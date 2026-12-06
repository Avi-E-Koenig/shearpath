import { describe, expect, it } from 'vitest';
import { failureText, largestSolveMb, settingsConflict, sizeClass, solveSettings } from '../src/domain/solve.ts';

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
    expect(solveSettings({ memoryMb: 2048 })).toEqual({ mode: 'interactive', stopMethod: 'auto', memoryMb: 2048 });
  });

  it('refuses a minimum run with no auto stop, or longer than the time limit', () => {
    expect(settingsConflict(solveSettings({ minimumSeconds: 120, timeLimitSeconds: 120 }), 120)).toBeUndefined();
    expect(settingsConflict(solveSettings({ stopMethod: 'quiet', timeLimitSeconds: 30 }), 120)).toBeUndefined();
    expect(settingsConflict(solveSettings({ stopMethod: 'quiet', minimumSeconds: 10 }), 120)).toMatch(/quiet has no minimum run/);
    expect(settingsConflict(solveSettings({ stopMethod: 'fixed', minimumSeconds: 0 }), 120)).toMatch(/fixed has no minimum run/);
    expect(settingsConflict(solveSettings({ minimumSeconds: 121, timeLimitSeconds: 120 }), 900)).toMatch(/longer than the time limit/);
  });

  it("refuses a minimum run longer than the size class's cap when the planner set no time limit, rather than cut it short", () => {
    expect(settingsConflict(solveSettings({ minimumSeconds: 120 }), sizeClass(5).capSeconds)).toBeUndefined();
    expect(settingsConflict(solveSettings({ minimumSeconds: 121 }), sizeClass(5).capSeconds)).toMatch(/longer than this job's cap \(120 s/);
    expect(settingsConflict(solveSettings({ minimumSeconds: 600 }), sizeClass(51).capSeconds)).toBeUndefined();
    expect(settingsConflict(solveSettings({ minimumSeconds: 600, timeLimitSeconds: 600 }), sizeClass(5).capSeconds)).toBeUndefined();
  });
});

describe('the most memory one solve may have', () => {
  it('is the worker container’s limit less 512 MB for Node, shared by its concurrent solves', () => {
    expect(largestSolveMb('2560m', 1)).toBe(2048);
    expect(largestSolveMb('1536m', 1)).toBe(1024);
    expect(largestSolveMb('2560M', 2)).toBe(1024);
    expect(largestSolveMb('4g', 2)).toBe(1792);
    expect(largestSolveMb('2gb', 1)).toBe(1536);
    expect(largestSolveMb('2560MB', 1)).toBe(2048);
    expect(largestSolveMb('2621440kb', 1)).toBe(2048);
    expect(largestSolveMb(String(1536 * 1024 * 1024), 1)).toBe(1024);
    expect(largestSolveMb('256m', 1)).toBe(0);
  });

  it('refuses a limit Compose wouldn’t read', () => {
    expect(() => largestSolveMb('lots', 1)).toThrow(/SOLVER_WORKER_MEMORY/);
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

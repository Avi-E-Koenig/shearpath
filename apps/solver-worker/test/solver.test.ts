import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { SolveInstance, SolveSettings } from '@shearpath/planning';
import { describe, expect, it } from 'vitest';
import { expectedSheets, solverArguments, solverFiles } from '../src/solver/instance.ts';
import { progressReader } from '../src/solver/progress.ts';
import { quietLongEnough, stopPlan } from '../src/solver/quiet-period.ts';
import { runSolve, type SolverCommand } from '../src/solver/runner.ts';

// The two-order demo, as a solve job snapshots it.
const demo: SolveInstance = {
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
const interactive: SolveSettings = { mode: 'interactive', stopMethod: 'auto', timeLimitSeconds: 60 };

describe("the solver's input", () => {
  it('writes the items and sheets in tenths of a millimetre, in the job’s item order, with rotation', () => {
    expect(solverFiles(demo)).toEqual({
      items: 'ID,WIDTH,HEIGHT,COPIES,ORIENTED\n0,5000,5000,8,0\n1,3000,5000,6,1\n',
      bins: 'ID,WIDTH,HEIGHT,COPIES\n0,10000,15000,10\n',
    });
    expect(() => solverFiles({ ...demo, sheet: { ...demo.sheet, widthMm: 1000.05 } })).toThrow(/finer than/);
  });

  it('passes the profile’s cuts and the limits as arguments', () => {
    const args = solverArguments({ ...demo, kerfMm: 3, firstCut: 'vertical' }, { items: 'i', bins: 'b', certificate: 'c' }, { timeLimitSeconds: 60, memoryMb: 1024 });
    const value = (flag: string) => args[args.indexOf(flag) + 1];
    expect([value('--number-of-stages'), value('--first-stage-orientation'), value('--cut-thickness')]).toEqual(['3', 'vertical', '30']);
    expect([value('--time-limit'), value('--memory-limit'), value('--objective')]).toEqual(['60', '1024', 'bin-packing']);
  });

  it('expects sheets from the part area: the demo needs 1.93', () => {
    expect(expectedSheets(demo)).toBeCloseTo(2.9 / 1.5);
  });
});

describe("the solver's log", () => {
  it('finds each improvement and the end, even split across chunks', () => {
    const read = progressReader();
    const log = readFileSync(fileURLToPath(new URL('./fixtures/demo-solve.log', import.meta.url)), 'utf8');
    const events = [read(log.slice(0, 1500)), read(log.slice(1500))].flat();
    expect(events).toEqual([{ kind: 'improvement', atSeconds: 0.053, sheets: 2 }, { kind: 'final' }]);
  });
});

describe('the quiet-period stop (vault: Quiet-Period Stop)', () => {
  it('waits longer for bigger jobs, and runs a large job for a minimum time', () => {
    expect(stopPlan(2, interactive)).toMatchObject({ windowSeconds: 30, minimumSeconds: 0, capSeconds: 60, quiet: true });
    expect(stopPlan(20, interactive)).toMatchObject({ windowSeconds: 60, minimumSeconds: 0 });
    expect(stopPlan(200, interactive)).toMatchObject({ windowSeconds: 60, minimumSeconds: 300 });
    expect(stopPlan(2, { ...interactive, stopMethod: 'quiet' })).toMatchObject({ windowSeconds: 60 });
    expect(stopPlan(2, { ...interactive, stopMethod: 'fixed' })).toMatchObject({ quiet: false });
  });

  it('stops after max(W, k × t_last) with nothing better, never before a first layout or the minimum', () => {
    const plan = stopPlan(2, interactive); // W = 30 s, k = 1
    expect(quietLongEnough(plan, 100, undefined)).toBe(false);
    expect(quietLongEnough(plan, 30.9, 1)).toBe(false);
    expect(quietLongEnough(plan, 31, 1)).toBe(true);
    expect(quietLongEnough(plan, 79, 40)).toBe(false); // a late improvement earns a 40 s wait
    expect(quietLongEnough(plan, 80, 40)).toBe(true);
    expect(quietLongEnough(stopPlan(200, interactive), 299, 1)).toBe(false);
    expect(quietLongEnough(stopPlan(2, { ...interactive, stopMethod: 'fixed' }), 59, 1)).toBe(false);
  });
});

describe('running a solve', () => {
  const fake =
    (mode: string): SolverCommand =>
    (args) => ({ file: 'env', args: [`FAKE_SOLVER=${mode}`, process.execPath, fileURLToPath(new URL('./fake-solver.ts', import.meta.url)), ...args] });
  const quick = { windowSeconds: 0.3, factor: 1, minimumSeconds: 0, capSeconds: 1, quiet: true };
  const run = (mode: string, extra = {}) =>
    runSolve({ instance: demo, settings: interactive, command: fake(mode), memoryMb: 64, plan: quick, checkEveryMs: 20, graceSeconds: 1, ...extra });

  it('stops a quiet solver and keeps its last certificate', async () => {
    const result = await run('improve-then-hang');
    expect(result).toMatchObject({ kind: 'certificate', stopReason: 'quiet-period', certificateCsv: expect.stringMatching(/^PLATE_ID/) });
  });

  it('reports a solver that finished on its own', async () => {
    expect(await run('finish')).toMatchObject({ kind: 'certificate', stopReason: 'finished' });
  });

  it('kills a solver that overruns its cap, and keeps its certificate', async () => {
    const result = await run('improve-then-hang', { plan: { ...quick, quiet: false } });
    expect(result).toMatchObject({ kind: 'certificate', stopReason: 'time-limit' });
  });

  it('reports a crash as nothing to keep, and no layout as no layout', async () => {
    expect(await run('crash')).toMatchObject({ kind: 'nothing', reason: 'the solver stopped unexpectedly (exit code 139)' });
    expect(await run('nothing')).toMatchObject({ kind: 'no-layout', reason: 'the solver found no layout (time-limit)' });
    expect(await runSolve({ instance: demo, settings: interactive, command: () => ({ file: '/no/such/solver', args: [] }), memoryMb: 64 })).toMatchObject({
      kind: 'nothing',
      reason: expect.stringContaining("the solver didn't start"),
    });
  });

  it('stops when the caller aborts, with nothing to report', async () => {
    const caller = new AbortController();
    setTimeout(() => caller.abort(), 100);
    expect(await run('improve-then-hang', { plan: { ...quick, quiet: false, capSeconds: 30 }, signal: caller.signal })).toEqual({ kind: 'aborted' });
  });
});

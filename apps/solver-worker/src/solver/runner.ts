import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SolveInstance, SolveMetrics, SolveSettings, StopReason } from '@shearpath/planning';
import { expectedSheets, parseCertificate, solverInput, validateLayout } from '@shearpath/solver-adapter';
import { peakMemorySampler } from './peak-memory.ts';
import { progressReader } from './progress.ts';
import { quietLongEnough, type StopPlan, stopPlan } from './quiet-period.ts';

// Runs one solve as a PackingSolver child process (ADR 0010): its own memory and time limits,
// the quiet-period stop, and a hard kill a little after the cap in case the solver overruns its
// own. The solver rewrites its certificate on every improvement, so whatever it last wrote is the
// best layout found, however the run ended (vault: Quiet-Period Stop). Only a quiet stop is sure
// not to land mid-write; after any other kill or a crash, a certificate that doesn't pass
// validation may be half-written, so it counts as nothing kept and another attempt runs.

/**
 * How to start the solver: the binary in the worker's image, or a wrapper around it in tests.
 * isSolver says the process started is the solver itself; only then is its peak memory measured,
 * since a wrapper's (docker, a shell) would say nothing of the solver's.
 */
export type SolverCommand = (args: string[]) => { readonly file: string; readonly args: string[]; readonly isSolver?: boolean };

export type RunResult =
  /** The solver left a certificate: validation decides whether it is a layout. */
  | { readonly kind: 'certificate'; readonly certificateCsv: string; readonly stopReason: StopReason; readonly metrics: SolveMetrics }
  /** It ran as asked but found no layout: retrying wouldn't help. */
  | { readonly kind: 'no-layout'; readonly reason: string; readonly metrics: SolveMetrics }
  /** It stopped with nothing to keep, for a reason another attempt might not meet: a crash. */
  | { readonly kind: 'nothing'; readonly reason: string; readonly metrics: SolveMetrics }
  /** The solver couldn't be started at all: the worker is misconfigured, not the job. */
  | { readonly kind: 'unavailable'; readonly reason: string }
  /** The caller stopped it: the attempt was superseded, or the worker is shutting down. */
  | { readonly kind: 'aborted' };

export interface RunOptions {
  readonly instance: SolveInstance;
  readonly settings: SolveSettings;
  readonly command: SolverCommand;
  readonly memoryMb: number;
  readonly signal?: AbortSignal;
  /** How often the quiet-period rule is checked. */
  readonly checkEveryMs?: number;
  /** How long past the cap before the solver is killed. */
  readonly graceSeconds?: number;
  /** Replaces the plan the job's size and settings give: for tests that can't wait 30 s. */
  readonly plan?: StopPlan;
}

export async function runSolve(options: RunOptions): Promise<RunResult> {
  const dir = await mkdtemp(join(tmpdir(), 'solve-'));
  try {
    return await run(options, dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function run(options: RunOptions, dir: string): Promise<RunResult> {
  const { instance, settings, signal } = options;
  if (signal?.aborted) return { kind: 'aborted' };
  const plan = options.plan ?? stopPlan(expectedSheets(instance), settings);
  const paths = { items: join(dir, 'items.csv'), bins: join(dir, 'bins.csv'), certificate: join(dir, 'certificate.csv') };
  const input = solverInput(instance);
  await writeFile(paths.items, input.items);
  await writeFile(paths.bins, input.bins);

  const { file, args, isSolver } = options.command([
    ...['--items', paths.items, '--bins', paths.bins, '--certificate', paths.certificate],
    ...input.args,
    ...['--time-limit', String(plan.capSeconds), '--memory-limit', String(options.memoryMb)],
  ]);
  const started = performance.now();
  const elapsed = () => (performance.now() - started) / 1000;
  const child = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const peak = peakMemorySampler(isSolver ? child.pid : undefined);
  // Sampled at once and on every line it prints, as well as on the timer, so a solver that ends
  // before the first tick, or exits on its memory limit between two, still leaves a floor.
  peak.sample();

  let stoppedBy: 'quiet' | 'cap' | 'caller' | undefined;
  // On the worker's clock, as the quiet-period check reads it: the solver's own clock starts later.
  let lastImprovement: number | undefined;
  let firstImprovement: number | undefined;
  let finalStatistics = false;
  let output = '';
  const read = progressReader();
  const onOutput = (chunk: Buffer) => {
    peak.sample();
    const text = chunk.toString();
    output = (output + text).slice(-20_000);
    for (const event of read(text)) {
      if (event.kind === 'improvement') {
        lastImprovement = elapsed();
        firstImprovement ??= lastImprovement;
      }
      else finalStatistics = true;
    }
  };
  child.stdout.on('data', onOutput);
  child.stderr.on('data', onOutput);

  const stop = (why: NonNullable<typeof stoppedBy>) => {
    if (stoppedBy) return;
    stoppedBy = why;
    peak.sample(); // the last chance: the high-water mark goes with the process
    child.kill('SIGKILL');
  };
  const check = setInterval(() => {
    peak.sample();
    if (quietLongEnough(plan, elapsed(), lastImprovement)) stop('quiet');
  }, options.checkEveryMs ?? 250);
  const cap = setTimeout(() => stop('cap'), (plan.capSeconds + (options.graceSeconds ?? 15)) * 1000);
  const onAbort = () => stop('caller');
  signal?.addEventListener('abort', onAbort);

  const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null; error?: Error }>((resolve) => {
    child.on('error', (error) => resolve({ code: null, signal: null, error }));
    child.on('close', (code, exitSignal) => resolve({ code, signal: exitSignal }));
  });
  clearInterval(check);
  clearTimeout(cap);
  signal?.removeEventListener('abort', onAbort);
  const seconds = toMs(elapsed());
  const metrics: SolveMetrics = {
    runSeconds: seconds,
    ...(firstImprovement !== undefined && { firstLayoutSeconds: toMs(firstImprovement) }),
    memoryLimitMb: options.memoryMb,
    ...(peak.mb !== undefined && { peakMemoryMb: peak.mb }),
  };

  if (stoppedBy === 'caller') return { kind: 'aborted' };
  if (exit.error) return { kind: 'unavailable', reason: `the solver didn't start: ${exit.error.message}` };

  const certificateCsv = await readFile(paths.certificate, 'utf8').catch(() => '');
  const ranToEnd = exit.code === 0 && finalStatistics;
  const stopReason: StopReason =
    stoppedBy === 'quiet'
      ? 'quiet-period'
      : stoppedBy === 'cap'
        ? 'time-limit'
        : /memory limit/i.test(output)
          ? 'memory-limit'
          : ranToEnd
            ? seconds >= plan.capSeconds - 0.5
              ? 'time-limit'
              : 'finished'
            : 'crashed';
  const how = exit.signal ? `signal ${exit.signal}` : `exit code ${exit.code}`;
  if (certificateCsv.trim() === '') {
    // A crash with nothing written might not happen again; a run that ended as asked would.
    if (stopReason === 'crashed') return { kind: 'nothing', reason: `the solver stopped unexpectedly (${how})`, metrics };
    return { kind: 'no-layout', reason: `the solver found no layout (${stopReason})`, metrics };
  }
  const cleanEnd = stopReason === 'quiet-period' || ranToEnd;
  if (!cleanEnd && !valid(instance, certificateCsv)) {
    return { kind: 'nothing', reason: `the solver stopped mid-write (${stopReason}, ${how})`, metrics };
  }
  return { kind: 'certificate', certificateCsv, stopReason, metrics };
}

/** Seconds to the millisecond, as stored. */
const toMs = (seconds: number) => Math.round(seconds * 1000) / 1000;

function valid(instance: SolveInstance, csv: string) {
  try {
    return validateLayout(instance, parseCertificate(csv)).ok;
  } catch {
    return false;
  }
}

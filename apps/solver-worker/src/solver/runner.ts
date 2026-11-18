import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SolveInstance, SolveSettings, StopReason } from '@shearpath/planning';
import { expectedSheets, solverArguments, solverFiles } from './instance.ts';
import { progressReader } from './progress.ts';
import { quietLongEnough, type StopPlan, stopPlan } from './quiet-period.ts';

// Runs one solve as a PackingSolver child process (ADR 0010): its own memory and time limits,
// the quiet-period stop, and a hard kill a little after the cap in case the solver overruns its
// own. The solver rewrites its certificate on every improvement, so whatever it last wrote is the
// best layout found, however the run ended (vault: Quiet-Period Stop).

/** How to start the solver: the binary in the worker's image, or a wrapper around it in tests. */
export type SolverCommand = (args: string[]) => { readonly file: string; readonly args: string[] };

export type RunResult =
  /** The solver left a certificate: validation decides whether it is a layout. */
  | { readonly kind: 'certificate'; readonly certificateCsv: string; readonly stopReason: StopReason; readonly seconds: number }
  /** It ran as asked but found no layout: retrying wouldn't help. */
  | { readonly kind: 'no-layout'; readonly reason: string; readonly seconds: number }
  /** It stopped with nothing to keep, for a reason another attempt might not meet: a crash. */
  | { readonly kind: 'nothing'; readonly reason: string; readonly seconds: number }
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
  const files = solverFiles(instance);
  await writeFile(paths.items, files.items);
  await writeFile(paths.bins, files.bins);

  const { file, args } = options.command(solverArguments(instance, paths, { timeLimitSeconds: plan.capSeconds, memoryMb: options.memoryMb }));
  const started = performance.now();
  const elapsed = () => (performance.now() - started) / 1000;
  const child = spawn(file, args, { stdio: ['ignore', 'pipe', 'pipe'] });

  let stoppedBy: 'quiet' | 'cap' | 'caller' | undefined;
  let lastImprovement: number | undefined;
  let finalStatistics = false;
  let output = '';
  const read = progressReader();
  const onOutput = (chunk: Buffer) => {
    const text = chunk.toString();
    output = (output + text).slice(-20_000);
    for (const event of read(text)) {
      if (event.kind === 'improvement') lastImprovement = event.atSeconds;
      else finalStatistics = true;
    }
  };
  child.stdout.on('data', onOutput);
  child.stderr.on('data', onOutput);

  const stop = (why: NonNullable<typeof stoppedBy>) => {
    if (stoppedBy) return;
    stoppedBy = why;
    child.kill('SIGKILL');
  };
  // A quiet stop only ever comes in a quiet period, so never while the certificate is being written.
  const check = setInterval(() => {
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
  const seconds = Math.round(elapsed() * 1000) / 1000;

  if (stoppedBy === 'caller') return { kind: 'aborted' };
  if (exit.error) return { kind: 'nothing', reason: `the solver didn't start: ${exit.error.message}`, seconds };

  const certificateCsv = await readFile(paths.certificate, 'utf8').catch(() => '');
  const memory = /memory limit/i.test(output);
  const stopReason: StopReason | undefined =
    stoppedBy === 'quiet'
      ? 'quiet-period'
      : stoppedBy === 'cap'
        ? 'time-limit'
        : memory
          ? 'memory-limit'
          : exit.code === 0 && finalStatistics
            ? seconds >= plan.capSeconds - 0.5
              ? 'time-limit'
              : 'finished'
            : undefined;
  if (!stopReason) {
    const how = exit.signal ? `signal ${exit.signal}` : `exit code ${exit.code}`;
    return { kind: 'nothing', reason: `the solver stopped unexpectedly (${how})`, seconds };
  }
  if (certificateCsv.trim() === '') return { kind: 'no-layout', reason: `the solver found no layout (${stopReason})`, seconds };
  return { kind: 'certificate', certificateCsv, stopReason, seconds };
}

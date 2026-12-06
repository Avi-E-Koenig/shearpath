import { setTimeout as sleep } from 'node:timers/promises';
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import {
  abandonSolveAttempt,
  type ClaimedSolve,
  claimSolveJob,
  completeSolveJob,
  failSolveJob,
  releaseSolveAttempt,
  renewSolveLease,
  type SolveMetrics,
} from '@shearpath/planning';
import type { Database } from '@shearpath/platform';
import { type Config, loadConfig } from './config.ts';
import { DATABASE } from './database.ts';
import { solveMemory } from './solver/memory.ts';
import { runSolve, type SolverCommand } from './solver/runner.ts';

/** The solver command and limits; tests swap the command for a wrapper around the solver image. */
export const SOLVER = Symbol('Solver');
export interface SolverSetup {
  readonly command: SolverCommand;
  readonly commit: string;
}

/**
 * Claims solve jobs and runs them (ADR 0010): up to SOLVER_CONCURRENCY at once, each under a lease
 * it renews while the solver runs. A renewal refused means another attempt holds the job, so the
 * solve is stopped and its result dropped. On shutdown the running solves stop and their jobs go
 * back to the queue, the attempt uncounted. A solver that won't start stops the loop and fails the
 * worker's health check: the image is broken, not the jobs.
 */
@Injectable()
export class SolveLoop implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(SolveLoop.name);
  private readonly config: Config = loadConfig();
  private readonly running = new Set<Promise<void>>();
  private readonly stopping = new AbortController();
  private loop?: Promise<void>;
  /** Why the loop stopped claiming, when the solver couldn't be started. */
  broken?: string;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(SOLVER) private readonly solver: SolverSetup,
  ) {}

  onApplicationBootstrap() {
    this.loop = this.claimForever();
  }

  async onApplicationShutdown() {
    this.stopping.abort();
    await this.loop;
    await Promise.allSettled(this.running);
  }

  private async claimForever() {
    const { signal } = this.stopping;
    while (!signal.aborted) {
      let claimed: ClaimedSolve | undefined;
      if (this.running.size < this.config.SOLVER_CONCURRENCY) {
        try {
          claimed = await claimSolveJob(this.db, { leaseSeconds: this.config.SOLVER_LEASE_SECONDS });
        } catch (error) {
          this.logger.error(`claiming a solve job failed: ${(error as Error).message}`);
        }
      }
      if (claimed && signal.aborted) {
        // Shutdown began while the claim was in flight: give the job straight back.
        await releaseSolveAttempt(this.db, claimed).catch(() => undefined);
        break;
      }
      if (claimed) {
        const solve = this.solve(claimed).finally(() => this.running.delete(solve));
        this.running.add(solve);
        continue;
      }
      await sleep(this.config.SOLVER_POLL_MS, undefined, { signal }).catch(() => undefined);
    }
  }

  private async solve(claimed: ClaimedSolve) {
    const job = `solve job ${claimed.solveJobId} (attempt ${claimed.attempt})`;
    this.logger.log(`${job}: started`);
    const attempt = new AbortController();
    const stop = () => attempt.abort();
    this.stopping.signal.addEventListener('abort', stop);
    const renewEvery = (this.config.SOLVER_LEASE_SECONDS * 1000) / 3;
    const renewal = setInterval(() => {
      renewSolveLease(this.db, { ...claimed, leaseSeconds: this.config.SOLVER_LEASE_SECONDS }).then(
        (held) => {
          if (!held) {
            this.logger.warn(`${job}: another attempt holds the job now; stopping`);
            attempt.abort();
          }
        },
        (error: Error) => this.logger.warn(`${job}: renewing the lease failed: ${error.message}`),
      );
    }, renewEvery);

    // Hoisted so a throw after the solver ran (saving the result, say) still logs what it measured.
    let metrics: SolveMetrics | undefined;
    try {
      const memory = solveMemory(claimed.settings, this.config);
      if (memory.kind === 'too-large') {
        clearInterval(renewal);
        const outcome = await failSolveJob(this.db, { ...claimed, failure: memory.reason });
        this.logger.warn(`${job}: ${memory.reason}; ${outcome}`);
        return;
      }
      const result = await runSolve({
        instance: claimed.instance,
        settings: claimed.settings,
        command: this.solver.command,
        memoryMb: memory.mb,
        signal: attempt.signal,
      });
      clearInterval(renewal);
      if (result.kind === 'aborted') {
        if (this.stopping.signal.aborted) {
          const outcome = await releaseSolveAttempt(this.db, claimed);
          this.logger.log(`${job}: stopped for shutdown, ${outcome}`);
        }
        return;
      }
      if (result.kind === 'unavailable') {
        await releaseSolveAttempt(this.db, claimed);
        this.broken = result.reason;
        this.logger.error(`${job}: ${result.reason}; the worker stops claiming solve jobs`);
        this.stopping.abort();
        return;
      }
      metrics = result.metrics;
      if (result.kind === 'nothing') {
        const outcome = await abandonSolveAttempt(this.db, { ...claimed, reason: result.reason, metrics });
        this.logger.warn(`${job}: ${result.reason} after ${metrics.runSeconds} s; ${outcome}`);
        this.logAttempt(claimed, metrics, outcome);
        return;
      }
      if (result.kind === 'no-layout') {
        const outcome = await failSolveJob(this.db, { ...claimed, failure: result.reason, metrics });
        this.logger.log(`${job}: ${result.reason} after ${metrics.runSeconds} s; ${outcome}`);
        this.logAttempt(claimed, metrics, outcome);
        return;
      }
      const saved = await completeSolveJob(this.db, {
        ...claimed,
        certificateCsv: result.certificateCsv,
        solverCommit: this.solver.commit,
        stopReason: result.stopReason,
        metrics,
      });
      this.logger.log(`${job}: ${result.stopReason} after ${metrics.runSeconds} s; ${saved.outcome}`);
      this.logAttempt(claimed, metrics, saved.outcome);
    } catch (error) {
      this.logger.error(`${job}: failed: ${(error as Error).stack ?? error}`);
      const outcome = await abandonSolveAttempt(this.db, { ...claimed, reason: 'an error in the worker', metrics }).catch(
        () => 'not recorded',
      );
      if (metrics) this.logAttempt(claimed, metrics, outcome);
    } finally {
      clearInterval(renewal);
      this.stopping.signal.removeEventListener('abort', stop);
    }
  }

  /**
   * One structured line for every attempt that ran the solver (#124), retries included: the job
   * stores only the measurements of the attempt that ended it. Peak memory is a floor, null when
   * not measured.
   */
  private logAttempt(claimed: ClaimedSolve, metrics: SolveMetrics, outcome: string) {
    this.logger.log({
      event: 'solve-attempt',
      solveJobId: claimed.solveJobId,
      attempt: claimed.attempt,
      outcome,
      runSeconds: metrics.runSeconds,
      firstLayoutSeconds: metrics.firstLayoutSeconds ?? null,
      memoryLimitMb: metrics.memoryLimitMb,
      peakMemoryMb: metrics.peakMemoryMb ?? null,
    });
  }
}

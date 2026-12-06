import { Inject, Injectable, Module, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { type Database, type HealthServer, sql, startHealthServer } from '@shearpath/platform';
import { loadConfig } from './config.ts';
import { DATABASE, DatabaseModule } from './database.ts';
import { SOLVER, SolveLoop, type SolverSetup } from './solve-loop.ts';

/** The binary in the worker's image (apps/solver-worker/Dockerfile). */
const SOLVER_BINARY = '/usr/local/bin/packingsolver_rectangleguillotine';

/**
 * GET /health for the worker, which has no HTTP API of its own: healthy while the database answers
 * and the solver starts.
 */
@Injectable()
export class WorkerHealth implements OnApplicationBootstrap, OnApplicationShutdown {
  private server?: HealthServer;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(SolveLoop) private readonly loop: SolveLoop,
  ) {}

  /** The bound port, once started (HEALTH_PORT=0 picks a free one). */
  get port() {
    return this.server?.port;
  }

  async onApplicationBootstrap() {
    this.server = await startHealthServer(loadConfig().HEALTH_PORT, async () => {
      if (this.loop.broken) throw new Error(this.loop.broken);
      await this.db.query(sql`select 1`);
    });
  }

  async onApplicationShutdown() {
    await this.server?.close();
  }
}

/** The binary in the worker's image, and the commit it was built from (Solver Version Pin). */
function installedSolver(): SolverSetup {
  const config = loadConfig();
  if (!config.SOLVER_COMMIT) throw new Error('SOLVER_COMMIT is not set: the worker records it with every candidate');
  return { command: (args) => ({ file: SOLVER_BINARY, args, isSolver: true }), commit: config.SOLVER_COMMIT };
}

/** The solver worker: claims solve jobs and runs each as a PackingSolver child process (ADR 0010). */
@Module({
  imports: [DatabaseModule],
  providers: [WorkerHealth, { provide: SOLVER, useFactory: installedSolver }, SolveLoop],
})
export class WorkerModule {}

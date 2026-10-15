import { Inject, Injectable, Module, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { type HealthServer, type Sql, startHealthServer } from '@shearpath/platform';
import { loadConfig } from './config.ts';
import { DatabaseModule, SQL } from './database.ts';

/** GET /health for the worker, which has no HTTP API of its own: healthy while the database answers. */
@Injectable()
export class WorkerHealth implements OnApplicationBootstrap, OnApplicationShutdown {
  private server?: HealthServer;

  constructor(@Inject(SQL) private readonly sql: Sql) {}

  /** The bound port, once started (HEALTH_PORT=0 picks a free one). */
  get port() {
    return this.server?.port;
  }

  async onApplicationBootstrap() {
    this.server = await startHealthServer(loadConfig().HEALTH_PORT, async () => {
      await this.sql`select 1`;
    });
  }

  async onApplicationShutdown() {
    await this.server?.close();
  }
}

/** The solver worker: job claiming and the PackingSolver runner arrive with #34's solve-flow PR. */
@Module({
  imports: [DatabaseModule],
  providers: [WorkerHealth],
})
export class WorkerModule {}

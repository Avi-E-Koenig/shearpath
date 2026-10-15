import { Inject, Injectable, Module, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { type HealthServer, type Sql, startHealthServer } from '@shearpath/platform';
import { loadConfig } from '../config.ts';
import { DatabaseModule, SQL } from '../database.ts';
import { numberOutboxProvider, OUTBOX_POLL_MS, OutboxPublisher } from './outbox-publisher.ts';

/** GET /health for the events command, which has no HTTP API of its own: healthy while the database answers. */
@Injectable()
export class EventsHealth implements OnApplicationBootstrap, OnApplicationShutdown {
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

/** The events command: the outbox publisher; the consumers and the live sender arrive with #34's later PRs. */
@Module({
  imports: [DatabaseModule],
  providers: [
    EventsHealth,
    numberOutboxProvider,
    { provide: OUTBOX_POLL_MS, useFactory: () => loadConfig().OUTBOX_POLL_MS },
    OutboxPublisher,
  ],
})
export class EventsModule {}

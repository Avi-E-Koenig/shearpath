import { Inject, Injectable, Module, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { type Database, type HealthServer, sql, startHealthServer } from '@shearpath/platform';
import { loadConfig } from '../config.ts';
import { DATABASE, DatabaseModule } from '../database.ts';
import { LiveDelivery } from './live-delivery.ts';
import { numberOutboxProvider, OUTBOX_POLL_MS, OutboxPublisher } from './outbox-publisher.ts';

/** GET /health for the events command, which has no HTTP API of its own: healthy while the database answers. */
@Injectable()
export class EventsHealth implements OnApplicationBootstrap, OnApplicationShutdown {
  private server?: HealthServer;

  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** The bound port, once started (HEALTH_PORT=0 picks a free one). */
  get port() {
    return this.server?.port;
  }

  async onApplicationBootstrap() {
    this.server = await startHealthServer(loadConfig().HEALTH_PORT, async () => {
      await this.db.query(sql`select 1`);
    });
  }

  async onApplicationShutdown() {
    await this.server?.close();
  }
}

/** The events command: the outbox publisher and the live-delivery consumer (ADR 0006, ADR 0013). */
@Module({
  imports: [DatabaseModule],
  providers: [
    EventsHealth,
    numberOutboxProvider,
    { provide: OUTBOX_POLL_MS, useFactory: () => loadConfig().OUTBOX_POLL_MS },
    OutboxPublisher,
    LiveDelivery,
  ],
})
export class EventsModule {}

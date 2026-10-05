import { type BeforeApplicationShutdown, Inject, Injectable, Logger, Module, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfirmedEmitterPool, deliverBatch, numberOutbox, type Sql } from '@spike/platform';
import { loadConfig } from '../config.ts';
import { DatabaseModule, SQL } from '../database.module.ts';
import { createLiveEmitter } from '../live/live-emitter.ts';
import { StartupCheckModule } from '../startup-check.module.ts';
import { PollLoop } from './poll-loop.ts';

const BATCH = 500;

/** Numbers the outbox until shutdown. Only one worker numbers at a time (ADR 0006). */
@Injectable()
export class OutboxPublisher implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(OutboxPublisher.name);
  private readonly loop: PollLoop;

  constructor(@Inject(SQL) sql: Sql) {
    this.loop = new PollLoop(loadConfig().EVENTS_POLL_MS, async () => {
      // A full batch means more may be waiting, so keep going before sleeping.
      for (;;) {
        const result = await numberOutbox(sql, BATCH);
        if (result.skipped || result.numbered === 0) return;
        this.logger.log(`numbered ${result.numbered} events`);
        if (result.numbered < BATCH) return;
      }
    }, this.logger);
  }

  onApplicationBootstrap() {
    this.loop.start();
  }

  beforeApplicationShutdown() {
    return this.loop.stop();
  }
}

/** Emits numbered events to their Socket.IO rooms in publication order, then checkpoints (ADR 0013). */
@Injectable()
export class LiveDelivery implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(LiveDelivery.name);
  private readonly pool: ConfirmedEmitterPool;
  private readonly loop: PollLoop;

  constructor(@Inject(SQL) sql: Sql) {
    this.pool = new ConfirmedEmitterPool(sql);
    const emit = createLiveEmitter(this.pool);
    this.loop = new PollLoop(loadConfig().EVENTS_POLL_MS, async () => {
      for (;;) {
        const delivered = await deliverBatch(sql, this.pool, emit, { batchSize: BATCH });
        if (delivered > 0) this.logger.log(`delivered ${delivered} events`);
        if (delivered < BATCH) return;
      }
    }, this.logger);
  }

  onApplicationBootstrap() {
    this.loop.start();
  }

  async beforeApplicationShutdown() {
    await this.loop.stop();
    await this.pool.release();
  }
}

@Module({
  imports: [DatabaseModule.forRoot((config) => config.EVENTS_DATABASE_URL), StartupCheckModule],
  providers: [OutboxPublisher, LiveDelivery],
})
export class EventsModule {}

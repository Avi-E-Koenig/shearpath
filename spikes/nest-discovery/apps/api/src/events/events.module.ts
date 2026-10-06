import { type BeforeApplicationShutdown, Inject, Injectable, Logger, Module, type OnApplicationBootstrap } from '@nestjs/common';
import { DELIVERY_BATCH_SIZE, deliverBatch, numberOutbox, type Sql } from '@spike/platform';
import { loadConfig, requireSetting } from '../config.ts';
import { DatabaseModule, SQL } from '../database.module.ts';
import { createLiveSender } from '../live/live-emitter.ts';
import { StartupCheckModule } from '../startup-check.module.ts';
import { PollLoop } from './poll-loop.ts';

const NUMBERING_BATCH_SIZE = 500;

/** Numbers the outbox until shutdown. Only one worker numbers at a time (ADR 0006). */
@Injectable()
export class OutboxPublisher implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(OutboxPublisher.name);
  private readonly loop: PollLoop;

  constructor(@Inject(SQL) sql: Sql) {
    this.loop = new PollLoop(
      loadConfig().EVENTS_POLL_MS,
      async () => {
        const result = await numberOutbox(sql, NUMBERING_BATCH_SIZE);
        if (result.skipped || result.numbered === 0) return false;
        this.logger.log(`numbered ${result.numbered} events`);
        return result.numbered === NUMBERING_BATCH_SIZE;
      },
      this.logger,
    );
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
  private readonly sender: ReturnType<typeof createLiveSender>;
  private readonly loop: PollLoop;

  constructor(@Inject(SQL) sql: Sql) {
    this.sender = createLiveSender(sql);
    this.loop = new PollLoop(
      loadConfig().EVENTS_POLL_MS,
      async () => {
        const delivered = await deliverBatch(sql, this.sender);
        if (delivered > 0) this.logger.log(`delivered ${delivered} events`);
        return delivered === DELIVERY_BATCH_SIZE;
      },
      this.logger,
    );
  }

  onApplicationBootstrap() {
    this.loop.start();
  }

  async beforeApplicationShutdown() {
    await this.loop.stop();
    await this.sender.release();
  }
}

@Module({
  imports: [DatabaseModule.forRoot((config) => requireSetting(config.EVENTS_DATABASE_URL, 'EVENTS_DATABASE_URL')), StartupCheckModule],
  providers: [OutboxPublisher, LiveDelivery],
})
export class EventsModule {}

import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { liveTopics } from '@shearpath/contracts';
import { type Database, deliverLive } from '@shearpath/platform';
import { setTimeout as sleep } from 'node:timers/promises';
import { DATABASE } from '../database.ts';
import { OUTBOX_POLL_MS } from './outbox-publisher.ts';

export const DELIVERY_BATCH_SIZE = 500;

/**
 * The live-delivery consumer (ADR 0013): sends each numbered event to its topics' rooms, in
 * publication order, after the outbox publisher numbers it. A full batch runs again at once;
 * otherwise it waits a poll interval. A failed pass sends nothing and is retried.
 */
@Injectable()
export class LiveDelivery implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(LiveDelivery.name);
  private readonly stop = new AbortController();
  private running?: Promise<void>;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(OUTBOX_POLL_MS) private readonly pollMs: number,
  ) {}

  onApplicationBootstrap() {
    this.running = this.loop();
  }

  async onApplicationShutdown() {
    this.stop.abort();
    await this.running;
  }

  private async loop() {
    while (!this.stop.signal.aborted) {
      try {
        const sent = await deliverLive(this.db, { topics: (event) => liveTopics(event.type, event.payload), batchSize: DELIVERY_BATCH_SIZE });
        if (sent === DELIVERY_BATCH_SIZE) continue;
      } catch (error) {
        this.logger.error(`live delivery failed: ${(error as Error).message}`);
      }
      await sleep(this.pollMs, undefined, { signal: this.stop.signal }).catch(() => {});
    }
  }
}

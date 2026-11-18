import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { type Database, deliverLive } from '@shearpath/platform';
import { setTimeout as sleep } from 'node:timers/promises';
import { DATABASE } from '../database.ts';
import { OUTBOX_POLL_MS } from './outbox-publisher.ts';

export const DELIVERY_BATCH_SIZE = 500;

/** One delivery pass: `deliverLive` on the events pool, swapped out by the tests. */
export const DELIVER_LIVE = Symbol('DeliverLive');
export type DeliverLive = () => Promise<number>;

export const deliverLiveProvider = {
  provide: DELIVER_LIVE,
  inject: [DATABASE],
  useFactory: (db: Database): DeliverLive => () => deliverLive(db, { batchSize: DELIVERY_BATCH_SIZE }),
};

/**
 * The live-delivery consumer (ADR 0013): sends each numbered event to its topics' rooms, in
 * publication order, after the outbox publisher numbers it. A full batch runs again at once;
 * otherwise it waits a poll interval. A failed pass sends nothing and is retried; while passes
 * keep failing, `failing` says why and the events health check reports it, since an event too
 * large to send stops delivery until someone deals with it (docs/runbooks/live-delivery.md).
 */
@Injectable()
export class LiveDelivery implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(LiveDelivery.name);
  private readonly stop = new AbortController();
  private running?: Promise<void>;
  /** Why the last pass failed, until one succeeds. */
  failing?: string;

  constructor(
    @Inject(DELIVER_LIVE) private readonly deliverOnce: DeliverLive,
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
        const sent = await this.deliverOnce();
        this.failing = undefined;
        if (sent === DELIVERY_BATCH_SIZE) continue;
      } catch (error) {
        const message = (error as Error).message;
        if (message !== this.failing) this.logger.error(`live delivery failed: ${message}`);
        this.failing = message;
      }
      await sleep(this.pollMs, undefined, { signal: this.stop.signal }).catch(() => {});
    }
  }
}

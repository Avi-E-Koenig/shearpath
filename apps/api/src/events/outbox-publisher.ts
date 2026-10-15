import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { type Database, numberOutbox, type PublishResult } from '@shearpath/platform';
import { setTimeout as sleep } from 'node:timers/promises';
import { DATABASE } from '../database.ts';

/** One numbering pass: `numberOutbox` on the events pool, swapped out by the tests. */
export const NUMBER_OUTBOX = Symbol('NumberOutbox');
export type NumberOutbox = () => Promise<PublishResult>;
export const BATCH_SIZE = 500;

export const numberOutboxProvider = {
  provide: NUMBER_OUTBOX,
  inject: [DATABASE],
  useFactory: (db: Database): NumberOutbox => () => numberOutbox(db, BATCH_SIZE),
};

/** Milliseconds between passes while the outbox is drained, from the environment. */
export const OUTBOX_POLL_MS = Symbol('OutboxPollMs');

/**
 * The outbox publisher (ADR 0006): numbers committed events in publication order, one pass at a
 * time. A full batch means more may be waiting, so it runs again at once; otherwise it waits a
 * poll interval. Another events process holding the lock makes a pass a no-op. A failed pass is
 * logged and retried: numbering is one transaction, so a failure leaves nothing half done.
 */
@Injectable()
export class OutboxPublisher implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(OutboxPublisher.name);
  private readonly stop = new AbortController();
  private running?: Promise<void>;

  constructor(
    @Inject(NUMBER_OUTBOX) private readonly numberOnce: NumberOutbox,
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
        const result = await this.numberOnce();
        if (!result.skipped && result.numbered === BATCH_SIZE) continue;
      } catch (error) {
        this.logger.error(`numbering the outbox failed: ${(error as Error).message}`);
      }
      await sleep(this.pollMs, undefined, { signal: this.stop.signal }).catch(() => {});
    }
  }
}

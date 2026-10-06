import type { Logger } from '@nestjs/common';

/**
 * Runs `tick` every `ms` until stopped. A tick that returns true found a full batch, so it runs
 * again at once instead of sleeping; a backlog drains without waiting a poll interval per batch.
 * `stop()` waits for a running tick to finish.
 */
export class PollLoop {
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private stopped = false;
  private readonly ms: number;
  private readonly tick: () => Promise<boolean>;
  private readonly logger: Logger;

  constructor(ms: number, tick: () => Promise<boolean>, logger: Logger) {
    this.ms = ms;
    this.tick = tick;
    this.logger = logger;
  }

  start() {
    this.schedule(0);
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }

  private schedule(delay: number) {
    this.timer = setTimeout(() => {
      this.running = this.drain()
        .catch((error: unknown) => this.logger.error(error))
        .finally(() => {
          if (!this.stopped) this.schedule(this.ms);
        });
    }, delay);
  }

  private async drain() {
    while (!this.stopped && (await this.tick()));
  }
}

import type { Logger } from '@nestjs/common';

/** Runs `tick` every `ms` until stopped; `stop()` waits for a running tick to finish. */
export class PollLoop {
  private timer?: NodeJS.Timeout;
  private running?: Promise<void>;
  private stopped = false;
  private readonly ms: number;
  private readonly tick: () => Promise<void>;
  private readonly logger: Logger;

  constructor(ms: number, tick: () => Promise<void>, logger: Logger) {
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
      this.running = this.tick()
        .catch((error: unknown) => this.logger.error(error))
        .finally(() => {
          if (!this.stopped) this.schedule(this.ms);
        });
    }, delay);
  }
}

import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { numberOutbox, type Sql } from '@spike/platform';
import { loadConfig, requireSetting } from '../config.ts';
import { DatabaseModule, SQL } from '../database.module.ts';
import { StartupCheckModule } from '../startup-check.module.ts';

/** Polls and numbers the outbox until shutdown. Only one worker numbers at a time. */
@Injectable()
export class OutboxPublisher implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(OutboxPublisher.name);
  private readonly pollMs = loadConfig().EVENTS_POLL_MS;
  private timer?: NodeJS.Timeout;
  private tick?: Promise<void>;
  private stopped = false;

  constructor(@Inject(SQL) private readonly sql: Sql) {}

  onApplicationBootstrap() {
    this.schedule(0);
  }

  async beforeApplicationShutdown() {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.tick;
  }

  private schedule(delay: number) {
    this.timer = setTimeout(() => {
      this.tick = this.numberBatch().finally(() => {
        if (!this.stopped) this.schedule(this.pollMs);
      });
    }, delay);
  }

  private async numberBatch() {
    try {
      const result = await numberOutbox(this.sql);
      if (!result.skipped && result.numbered > 0) this.logger.log(`numbered ${result.numbered} events`);
    } catch (error) {
      this.logger.error(error);
    }
  }
}

@Module({
  imports: [DatabaseModule.forRoot((config) => requireSetting(config.EVENTS_DATABASE_URL, 'EVENTS_DATABASE_URL')), StartupCheckModule],
  providers: [OutboxPublisher],
})
export class EventsModule {}

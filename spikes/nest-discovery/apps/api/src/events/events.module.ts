import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnApplicationBootstrap,
  type OnModuleInit,
} from '@nestjs/common';
import { assertMigrated, recordedRequiredMigrations } from '@spike/migrations';
import { numberOutbox, type Sql } from '@spike/platform';
import { loadConfig } from '../config.ts';
import { DatabaseModule, SQL } from '../database.module.ts';

/** The migrations this build requires, as recorded with its schema snapshot (ADR 0019). */
export const REQUIRED_MIGRATIONS = Symbol('REQUIRED_MIGRATIONS');

/** Refuses to start while a required migration is missing; newer ones are fine. */
@Injectable()
class StartupCheck implements OnModuleInit {
  constructor(
    @Inject(SQL) private readonly sql: Sql,
    @Inject(REQUIRED_MIGRATIONS) private readonly required: string[],
  ) {}

  onModuleInit() {
    return assertMigrated(this.sql, this.required);
  }
}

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
      this.tick = this.publish().finally(() => {
        if (!this.stopped) this.schedule(this.pollMs);
      });
    }, delay);
  }

  private async publish() {
    try {
      const result = await numberOutbox(this.sql);
      if (!result.skipped && result.numbered > 0) this.logger.log(`numbered ${result.numbered} events`);
    } catch (error) {
      this.logger.error(error);
    }
  }
}

@Module({
  imports: [DatabaseModule.forRoot((config) => config.EVENTS_DATABASE_URL)],
  providers: [
    { provide: REQUIRED_MIGRATIONS, useFactory: recordedRequiredMigrations },
    StartupCheck,
    OutboxPublisher,
  ],
})
export class EventsModule {}

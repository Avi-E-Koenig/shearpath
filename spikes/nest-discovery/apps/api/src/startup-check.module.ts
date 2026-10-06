import { Inject, Injectable, Module, type OnModuleInit } from '@nestjs/common';
import { assertMigrated, recordedRequiredMigrations } from '@spike/migrations';
import type { Sql } from '@spike/platform';
import { SQL } from './database.module.ts';

/** The migrations this build requires, as recorded with its schema snapshot (ADR 0019). */
export const REQUIRED_MIGRATIONS = Symbol('REQUIRED_MIGRATIONS');

/** Every command refuses to start while a required migration is missing; newer ones are fine. */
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

@Module({
  providers: [{ provide: REQUIRED_MIGRATIONS, useFactory: recordedRequiredMigrations }, StartupCheck],
})
export class StartupCheckModule {}

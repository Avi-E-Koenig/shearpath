import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { connect, type Sql } from '@spike/platform';
import { loadConfig } from './config.ts';

export const SQL = Symbol('SQL');

@Global()
@Module({
  providers: [{ provide: SQL, useFactory: () => connect(loadConfig().DATABASE_URL) }],
  exports: [SQL],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(SQL) private readonly sql: Sql) {}

  async onApplicationShutdown() {
    await this.sql.end({ timeout: 5 });
  }
}

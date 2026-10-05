import { type DynamicModule, Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { connect, type Sql } from '@spike/platform';
import { type Config, loadConfig } from './config.ts';

export const SQL = Symbol('SQL');

/** The database provider both commands share; each picks the role it connects as. */
@Global()
@Module({})
export class DatabaseModule implements OnApplicationShutdown {
  static forRoot(url: (config: Config) => string): DynamicModule {
    return {
      module: DatabaseModule,
      providers: [{ provide: SQL, useFactory: () => connect(url(loadConfig())) }],
      exports: [SQL],
    };
  }

  constructor(@Inject(SQL) private readonly sql: Sql) {}

  async onApplicationShutdown() {
    await this.sql.end({ timeout: 5 });
  }
}

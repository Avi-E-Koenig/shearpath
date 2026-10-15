import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { loadDatabaseConfig, openDatabase, type Sql } from '@shearpath/platform';

/** The injection token for the command's postgres.js pool. */
export const SQL = Symbol('Sql');

/** Closes the pool on shutdown, after the handlers that use it. */
@Injectable()
class DatabaseShutdown implements OnApplicationShutdown {
  constructor(@Inject(SQL) private readonly sql: Sql) {}

  async onApplicationShutdown() {
    await this.sql.end();
  }
}

/**
 * The pool for both commands, as the role in DB_USER (ADR 0020). Opening it runs the startup
 * check, so a command whose migrations are missing fails to start (ADR 0019).
 */
@Module({
  providers: [{ provide: SQL, useFactory: () => openDatabase(loadDatabaseConfig()) }, DatabaseShutdown],
  exports: [SQL],
})
export class DatabaseModule {}

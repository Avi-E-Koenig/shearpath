import { Inject, Injectable, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { type Database, loadDatabaseConfig, openDatabase } from '@shearpath/platform';

/** The injection token for the command's node-postgres pool. */
export const DATABASE = Symbol('Database');

/** Closes the pool on shutdown, after the handlers that use it. */
@Injectable()
class DatabaseShutdown implements OnApplicationShutdown {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async onApplicationShutdown() {
    await this.db.end();
  }
}

/**
 * The pool for both commands, as the role in DB_USER (ADR 0020). Opening it runs the startup
 * check, so a command whose migrations are missing fails to start (ADR 0019).
 */
@Module({
  providers: [
    {
      provide: DATABASE,
      useFactory: () => {
        const logger = new Logger('Database');
        return openDatabase(loadDatabaseConfig(), undefined, {
          onIdleError: (error) => logger.warn(`idle connection lost, reconnecting on demand: ${error.message}`),
        });
      },
    },
    DatabaseShutdown,
  ],
  exports: [DATABASE],
})
export class DatabaseModule {}

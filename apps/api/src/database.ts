import { Inject, Injectable, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { type Database, type DatabaseConfig, loadDatabaseConfig, openDatabase } from '@shearpath/platform';

/** The injection token for the command's node-postgres pool. */
export const DATABASE = Symbol('Database');
/** The injection token for api's second pool, as shearpath_auth: sign-in, sessions, accounts (ADR 0022). */
export const AUTH_DATABASE = Symbol('AuthDatabase');

/**
 * The same database as shearpath_auth, with AUTH_DB_PASSWORD. Only the api reads it, and only for
 * sign-in, the session lookup and account management. Credentials never get defaults (ADR 0021).
 */
export function loadAuthDatabaseConfig(env: NodeJS.ProcessEnv = process.env): DatabaseConfig {
  const password = env.AUTH_DB_PASSWORD;
  if (!password) throw new Error('AUTH_DB_PASSWORD is not set');
  return { ...loadDatabaseConfig(env), user: 'shearpath_auth', password };
}

/** Closes the pool on shutdown, after the handlers that use it. */
@Injectable()
class DatabaseShutdown implements OnApplicationShutdown {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async onApplicationShutdown() {
    await this.db.end();
  }
}

/** Closes the auth pool on shutdown. */
@Injectable()
class AuthDatabaseShutdown implements OnApplicationShutdown {
  constructor(@Inject(AUTH_DATABASE) private readonly db: Database) {}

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

/** The api's auth pool (ADR 0022). Not in DatabaseModule: `events` has no business with sessions. */
@Module({
  providers: [
    {
      provide: AUTH_DATABASE,
      useFactory: () => {
        const logger = new Logger('AuthDatabase');
        return openDatabase(loadAuthDatabaseConfig(), undefined, {
          onIdleError: (error) => logger.warn(`idle auth connection lost, reconnecting on demand: ${error.message}`),
        });
      },
    },
    AuthDatabaseShutdown,
  ],
  exports: [AUTH_DATABASE],
})
export class AuthDatabaseModule {}

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { sql, type SqlQuery } from './sql.ts';

/** Where a service's role connects. Each service has its own role (ADR 0020). */
export interface DatabaseConfig {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password: string;
}

/**
 * The connection from DB_HOST, DB_PORT (default 5432), DB_NAME, DB_USER and DB_PASSWORD, the
 * same names in every service. Credentials never get defaults (ADR 0021).
 */
export function loadDatabaseConfig(env: NodeJS.ProcessEnv = process.env): DatabaseConfig {
  const required = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`${name} is not set`);
    return value;
  };
  const port = Number(env.DB_PORT ?? 5432);
  if (!Number.isInteger(port) || port <= 0) throw new Error('DB_PORT is not a port number');
  return {
    host: required('DB_HOST'),
    port,
    database: required('DB_NAME'),
    user: required('DB_USER'),
    password: required('DB_PASSWORD'),
  };
}

/** Anything that runs a statement and returns its rows: the pool or a transaction. */
export interface Queryable {
  query<R extends object = Record<string, unknown>>(query: SqlQuery): Promise<R[]>;
}

/** A statement on a transaction that has already committed or rolled back. */
export class TransactionClosed extends Error {
  constructor() {
    super('the transaction is over: its statements can no longer run');
    this.name = 'TransactionClosed';
  }
}

/**
 * One transaction on a checked-out connection. Once the transaction ends, by commit, rollback or
 * a lost connection, every later statement throws instead of running, so code that carries on
 * after a failure can't commit half of its work on another session (#90).
 */
export class Transaction implements Queryable {
  #client: pg.PoolClient;
  #open = true;
  #savepoints = 0;

  constructor(client: pg.PoolClient) {
    this.#client = client;
  }

  async query<R extends object = Record<string, unknown>>(query: SqlQuery): Promise<R[]> {
    if (!this.#open) throw new TransactionClosed();
    return (await this.#client.query<R>(query.text, query.values as unknown[])).rows;
  }

  /** Runs `work` in a savepoint: rolled back to it if `work` throws, then rethrown. */
  async savepoint<T>(work: () => Promise<T>): Promise<T> {
    const name = `sp_${++this.#savepoints}`; // generated here, never input
    await this.query({ text: `savepoint ${name}`, values: [] });
    try {
      const result = await work();
      await this.query({ text: `release savepoint ${name}`, values: [] });
      return result;
    } catch (error) {
      await this.query({ text: `rollback to savepoint ${name}`, values: [] });
      throw error;
    }
  }

  /** Ends the transaction's use: called by `Database.transaction` once it commits or rolls back. */
  close() {
    this.#open = false;
  }
}

export type TransactionMode = 'serializable' | 'read committed' | 'read only';

const BEGIN: Record<TransactionMode, string> = {
  serializable: 'begin isolation level serializable',
  'read committed': 'begin isolation level read committed',
  'read only': 'begin read only',
};

/** A node-postgres pool with transactions (ADR 0018). */
export class Database implements Queryable {
  readonly #pool: pg.Pool;
  readonly #config?: DatabaseConfig;
  #ended?: Promise<void>;

  constructor(pool: pg.Pool, config?: DatabaseConfig) {
    this.#pool = pool;
    this.#config = config;
  }

  async query<R extends object = Record<string, unknown>>(query: SqlQuery): Promise<R[]> {
    return (await this.#pool.query<R>(query.text, query.values as unknown[])).rows;
  }

  /** The node-postgres pool itself, for a library that takes one: the Socket.IO adapter (ADR 0013). */
  get pool(): pg.Pool {
    return this.#pool;
  }

  /**
   * A new pool of `max` connections to the same database as the same role, for work that must not
   * take this pool's connections: the Socket.IO adapter's listener and heartbeats (ADR 0013). Its
   * owner ends it.
   */
  separatePool(max: number, onIdleError: (error: Error) => void): pg.Pool {
    if (!this.#config) throw new Error('this database was opened without its config');
    const pool = new pg.Pool({ ...this.#config, max });
    pool.on('error', onIdleError);
    return pool;
  }

  /**
   * Runs `work` in one transaction on one connection: committed if it returns, rolled back if it
   * throws. A connection that broke along the way is destroyed, not returned to the pool.
   */
  async transaction<T>(mode: TransactionMode, work: (tx: Transaction) => Promise<T>): Promise<T> {
    const client = await this.#pool.connect();
    // A checked-out client that loses its connection emits `error`; unhandled, that would be an
    // uncaught exception. The statement in flight rejects as well, so recording it is enough.
    let broken: Error | undefined;
    const onError = (error: Error) => (broken ??= error);
    client.on('error', onError);
    const tx = new Transaction(client);
    try {
      await client.query(BEGIN[mode]);
      const result = await work(tx);
      await client.query('commit');
      return result;
    } catch (error) {
      if (!broken) await client.query('rollback').catch((rollbackError: Error) => (broken = rollbackError));
      throw error;
    } finally {
      tx.close();
      client.off('error', onError);
      client.release(broken);
    }
  }

  /** Closes the pool. Safe to call more than once: shutdown hooks and test cleanup may both call it. */
  end(): Promise<void> {
    return (this.#ended ??= this.#pool.end());
  }
}

export interface ConnectOptions {
  /** Pool size; defaults to 5. */
  readonly max?: number;
  /**
   * An idle pooled connection that dies emits `error` on the pool; node-postgres drops it and
   * reconnects on demand, but without a listener the event would crash the process.
   */
  readonly onIdleError?: (error: Error) => void;
}

export function connect(config: DatabaseConfig, options: ConnectOptions = {}): Database {
  const pool = new pg.Pool({ ...config, max: options.max ?? 5 });
  pool.on('error', options.onIdleError ?? ((error) => console.error(`idle database connection lost: ${error.message}`)));
  return new Database(pool, config);
}

/** The build's recorded set, written with db/schema.sql by `pnpm db:snapshot` (ADR 0019). */
export const requiredMigrationsFile = fileURLToPath(new URL('../../../db/required-migrations.txt', import.meta.url));

/** Every migration version a build requires, not just the highest (ADR 0019). */
export async function readRequiredMigrations(file = requiredMigrationsFile): Promise<string[]> {
  return (await readFile(file, 'utf8')).split('\n').filter(Boolean);
}

/** Required versions the database hasn't applied. Newer, unknown versions are fine. */
export async function missingMigrations(db: Queryable, required: readonly string[]): Promise<string[]> {
  if (required.length === 0) return [];
  const rows = await db.query<{ version: string }>(sql`select version from public.schema_migrations`);
  const applied = new Set(rows.map((row) => row.version));
  return required.filter((version) => !applied.has(version));
}

export class MissingMigrations extends Error {
  readonly missing: readonly string[];
  constructor(missing: readonly string[]) {
    super(`missing required migrations: ${missing.join(', ')}`);
    this.name = 'MissingMigrations';
    this.missing = missing;
  }
}

/** The startup check, and the first half of deploy:check: every required version is applied. */
export async function assertMigrated(db: Queryable, required: readonly string[]): Promise<void> {
  const missing = await missingMigrations(db, required);
  if (missing.length > 0) throw new MissingMigrations(missing);
}

/**
 * Connects and runs the startup check (ADR 0019): `api`, `events` and `solver-worker` refuse to
 * start if a migration the build requires is missing. Closes the pool if the check fails.
 */
export async function openDatabase(
  config: DatabaseConfig,
  required?: readonly string[],
  options?: ConnectOptions,
): Promise<Database> {
  const db = connect(config, options);
  try {
    await assertMigrated(db, required ?? (await readRequiredMigrations()));
    return db;
  } catch (error) {
    await db.end();
    throw error;
  }
}

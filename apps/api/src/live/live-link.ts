import { Logger } from '@nestjs/common';
import { createAdapter } from '@socket.io/postgres-adapter';
import type { Database } from '@shearpath/platform';
import type pg from 'pg';

/**
 * The api replica's link to the other replicas and to `events` (ADR 0013): @socket.io/postgres-
 * adapter over the api's own pool, LISTENing on one connection of it. The link knows whether that
 * connection is listening. When it is lost, every socket on this replica is disconnected at once:
 * one kept connected could miss events and then apply a later one past the gap. Until the adapter
 * listens again, the gateway refuses new connections.
 */
export class LiveLink {
  private readonly logger = new Logger(LiveLink.name);
  private readonly lostHandlers = new Set<() => void>();
  /** True while the adapter's connection is LISTENing. */
  listening = false;
  /** The adapter for the Socket.IO server; none when the database has no pool (unit tests). */
  readonly adapter?: ReturnType<typeof createAdapter>;

  constructor(db: Database) {
    const pool = (db as Partial<Database>).pool;
    if (!pool) return;
    this.adapter = createAdapter(this.watched(pool), {
      tableName: 'platform.socket_io_attachments',
      errorHandler: (error) => this.logger.warn(`socket.io adapter: ${error.message}`),
    });
  }

  /** The api is shutting down: losing the connection from here on is expected. */
  closing() {
    this.listening = false;
  }

  /** Runs `handler` each time the adapter's connection is lost. */
  onLost(handler: () => void) {
    this.lostHandlers.add(handler);
  }

  /** The pool as the adapter sees it, with its listening connection watched. */
  private watched(pool: pg.Pool): pg.Pool {
    const connect = async () => {
      const client = await pool.connect();
      // Watch the adapter's LISTEN to know when it listens. Every call goes through untouched, and
      // the override comes off when the client goes back to the pool, which reuses it for queries.
      const query = client.query;
      const release = client.release;
      const watchedQuery = (...args: unknown[]) => {
        const result = (query as (...a: unknown[]) => unknown).apply(client, args);
        if (typeof args[0] === 'string' && args[0].startsWith('LISTEN') && result instanceof Promise) {
          result.then(
            () => {
              this.listening = true;
              this.logger.log('listening for live events');
            },
            () => undefined,
          );
        }
        return result;
      };
      const restore = () => {
        client.query = query;
        client.release = release;
        client.off('end', onEnd);
        client.off('error', onError);
      };
      const onError = (error: Error) => this.logger.warn(`live listener connection failed: ${error.message}`);
      const onEnd = () => {
        // The adapter drops a dead client without giving it back, which would leave the pool
        // waiting for it forever (and pool.end() with it): destroy it here.
        restore();
        client.release(new Error('live listener connection lost'));
        this.lost();
      };
      client.query = watchedQuery as typeof client.query;
      client.release = ((error?: Error | boolean) => {
        restore();
        return release.call(client, error);
      }) as typeof client.release;
      client.on('error', onError);
      client.on('end', onEnd);
      return client;
    };
    // Only what the adapter calls: connect() for its listener, query() for everything else. Not a
    // proxy of the pool: the pool's own query() calls this.connect(callback) internally.
    const query = (text: string, values?: unknown[]) => pool.query(text, values);
    return { connect, query } as unknown as pg.Pool;
  }

  private lost() {
    if (!this.listening) return;
    this.listening = false;
    this.logger.warn('lost the live listener connection: disconnecting this replica’s sockets');
    for (const handler of this.lostHandlers) handler();
  }
}

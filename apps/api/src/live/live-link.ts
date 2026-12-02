import { Logger, type OnApplicationShutdown } from '@nestjs/common';
import { createAdapter } from '@socket.io/postgres-adapter';
import type { Database } from '@shearpath/platform';
import type pg from 'pg';

/** How often the adapter announces itself on its channel; its own listener hears that too. */
export const HEARTBEAT_MS = 5000;
/** Silence on the listener for this long means its connection is dead without having said so. */
export const SILENCE_MS = 3 * HEARTBEAT_MS;

/** The adapter's own pool: its listener, plus its heartbeats and attachment cleanup beside it. */
export const ADAPTER_POOL_MAX = 3;

/**
 * The api replica's link to the other replicas and to `events` (ADR 0013): @socket.io/postgres-
 * adapter over a small pool of its own, LISTENing on one connection of it, so the listener never
 * holds one of the connections REST and subscribe replays share. The link knows whether that
 * connection is listening. When it is lost, every socket on this replica is disconnected at once:
 * one kept connected could miss events and then apply a later one past the gap. Until the adapter
 * listens again, the gateway refuses new connections and the health check answers 503.
 */
export class LiveLink implements OnApplicationShutdown {
  private readonly logger = new Logger(LiveLink.name);
  private readonly lostHandlers = new Set<() => void>();
  /** True while the adapter's connection is LISTENing. */
  listening = false;
  /** Counts the losses: a check that spans an await compares it before and after. */
  generation = 0;
  /** The adapter for the Socket.IO server; none when the database has no pool (unit tests). */
  readonly adapter?: ReturnType<typeof createAdapter>;
  /** The adapter's own pool, ended at shutdown after the gateway has closed the adapter. */
  private readonly pool?: pg.Pool;

  constructor(db: Database) {
    if (!(db as Partial<Database>).separatePool) return;
    const pool = db.separatePool(ADAPTER_POOL_MAX, (error) => this.logger.warn(`idle live connection lost: ${error.message}`));
    this.pool = pool;
    const listener = watchListener(pool, {
      listening: () => {
        if (!this.listening) this.logger.log('listening for live events');
        this.listening = true;
      },
      lost: () => this.lost(),
      warn: (message) => this.logger.warn(message),
    });
    this.adapter = createAdapter(listener, {
      tableName: 'platform.socket_io_attachments',
      heartbeatInterval: HEARTBEAT_MS,
      errorHandler: (error) => this.logger.warn(`socket.io adapter: ${error.message}`),
    });
  }

  async onApplicationShutdown() {
    await this.pool?.end();
  }

  /** Live updates can be served: the adapter listens, or there is no adapter (unit tests). */
  get ready(): boolean {
    return !this.adapter || this.listening;
  }

  /** The api is shutting down: losing the connection from here on is expected. */
  closing() {
    this.listening = false;
  }

  /** Runs `handler` each time the adapter's connection is lost. */
  onLost(handler: () => void) {
    this.lostHandlers.add(handler);
  }

  private lost() {
    if (!this.listening) return;
    this.listening = false;
    this.generation++;
    this.logger.warn('lost the live listener connection: disconnecting this replica’s sockets');
    for (const handler of this.lostHandlers) handler();
  }
}

export interface ListenerEvents {
  /** A LISTEN succeeded on the current listener connection. */
  listening(): void;
  /** The current listener connection is gone. */
  lost(): void;
  warn(message: string): void;
}

interface Watched {
  readonly client: pg.PoolClient;
  /** Gives the client back to the pool, once. */
  giveBack(error?: Error | boolean): void;
}

/**
 * The pool as the adapter (0.5) sees it, with its listener connection watched. Only what the
 * adapter calls: connect() for its listener, query() for everything else. Not a proxy of the pool:
 * the pool's own query() calls this.connect(callback) internally.
 *
 * What the adapter leaves to us:
 * - A listener that dies is dropped without being given back, which would leave the pool waiting
 *   for it forever (and pool.end() with it). One whose setup LISTEN fails is dropped the same way.
 * - A listener that dies during its LISTEN schedules two reconnects (its catch and its `end`
 *   handler), so two connections end up listening and the adapter keeps only the last. The
 *   earlier one is given back when the later one listens.
 * - A connection that dies without a word (no FIN or RST) never ends. The adapter's heartbeats
 *   reach its own listener every HEARTBEAT_MS, so SILENCE_MS without a notification drops it.
 */
export function watchListener(pool: pg.Pool, events: ListenerEvents): pg.Pool {
  let current: Watched | undefined;

  const connect = async () => {
    const client = await pool.connect();
    const query = client.query;
    const release = client.release;
    let givenBack = false;
    let heardAt = Date.now();
    let watchdog: NodeJS.Timeout | undefined;

    const onError = (error: Error) => events.warn(`live listener connection failed: ${error.message}`);
    const onNotification = () => {
      heardAt = Date.now();
    };
    const watched: Watched = {
      client,
      giveBack(error) {
        if (givenBack) return;
        givenBack = true;
        clearInterval(watchdog);
        // The override comes off when the client goes back: the pool reuses it for queries.
        client.query = query;
        client.release = release;
        client.off('end', onEnd);
        client.off('error', onError);
        client.off('notification', onNotification);
        release.call(client, error);
      },
    };
    function onEnd() {
      watched.giveBack(new Error('live listener connection lost'));
      if (current === watched) {
        current = undefined;
        events.lost();
      }
    }
    const listened = () => {
      if (givenBack) return;
      if (current !== watched) {
        if (current) {
          // The adapter replaces the earlier listener with this one: give the earlier one back
          // without its `end`, which would make the adapter forget this one and reconnect again.
          current.client.removeAllListeners('end');
          current.client.removeAllListeners('notification');
          current.giveBack(new Error('replaced by a newer live listener'));
        }
        current = watched;
        heardAt = Date.now();
        watchdog = setInterval(() => {
          if (Date.now() - heardAt < SILENCE_MS) return;
          events.warn(`no notification on the live listener for ${SILENCE_MS} ms: dropping it`);
          // end() would wait on a dead peer; destroying the socket ends the client at once.
          (client as unknown as { connection: { stream: { destroy(): void } } }).connection.stream.destroy();
        }, HEARTBEAT_MS);
        watchdog.unref();
      }
      events.listening();
    };

    // Watch the adapter's LISTEN. Every call goes through untouched.
    client.query = ((...args: unknown[]) => {
      const result = (query as (...a: unknown[]) => unknown).apply(client, args);
      if (typeof args[0] === 'string' && args[0].startsWith('LISTEN') && result instanceof Promise) {
        result.then(listened, () => {
          // A setup LISTEN that failed: the adapter drops this client and reconnects.
          if (current !== watched) watched.giveBack(new Error('LISTEN failed'));
        });
      }
      return result;
    }) as typeof client.query;
    client.release = ((error?: Error | boolean) => {
      if (current === watched) current = undefined;
      watched.giveBack(error);
    }) as typeof client.release;
    client.on('error', onError);
    client.on('end', onEnd);
    client.on('notification', onNotification);
    return client;
  };
  const query = (text: string, values?: unknown[]) => pool.query(text, values);
  return { connect, query } as unknown as pg.Pool;
}

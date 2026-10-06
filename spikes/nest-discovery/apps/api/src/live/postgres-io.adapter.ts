import type { INestApplicationContext } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/postgres-adapter';
import type pg from 'pg';
import type { Server, ServerOptions } from 'socket.io';
import { ATTACHMENTS_TABLE } from './live-emitter.ts';

export const PG_POOL = Symbol('PG_POOL');

/**
 * Socket.IO with the postgres adapter (ADR 0013). The adapter needs a node-postgres pool for
 * LISTEN; everything else in the app uses postgres.js. Pinned to adapter 0.3.1: later releases
 * ignore what @socket.io/postgres-emitter 0.1.1 sends (see the spike README).
 */
export class PostgresIoAdapter extends IoAdapter {
  private readonly pool: pg.Pool;

  constructor(app: INestApplicationContext) {
    super(app);
    this.pool = app.get(PG_POOL);
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    // The gateway's own options carry transports: ['websocket'].
    const server: Server = super.createIOServer(port, options);
    server.adapter(createAdapter(this.pool, { tableName: ATTACHMENTS_TABLE }));
    return server;
  }
}

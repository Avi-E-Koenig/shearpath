import { type INestApplicationContext, Inject, Logger, Module, type OnApplicationShutdown } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import {
  ConnectedSocket,
  MessageBody,
  type OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import { createAdapter } from '@socket.io/postgres-adapter';
import pg from 'pg';
import type { Server, ServerOptions, Socket } from 'socket.io';
import { eventTypesOf, type Replay, roomOf, Subscribe } from '@spike/contracts';
import { readInWorkspace, type Sql, WorkspaceId } from '@spike/platform';
import { loadConfig } from '../config.ts';
import { SQL } from '../database.module.ts';
import { ATTACHMENTS_TABLE } from './live-emitter.ts';

export const PG_POOL = Symbol('PG_POOL');

/**
 * Socket.IO with the postgres adapter, WebSocket transport only (ADR 0013). The adapter needs a
 * node-postgres pool for LISTEN; everything else in the app uses postgres.js.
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

type WorkspaceSocket = Socket & { data: { workspaceId: WorkspaceId } };

@WebSocketGateway({ transports: ['websocket'] })
class LiveGateway implements OnGatewayConnection {
  private readonly logger = new Logger(LiveGateway.name);

  constructor(@Inject(SQL) private readonly sql: Sql) {}

  /** The workspace is fixed per connection; a socket only ever joins its own workspace's rooms. */
  handleConnection(socket: WorkspaceSocket) {
    const workspaceId = WorkspaceId.safeParse(socket.handshake.auth.workspaceId);
    if (!workspaceId.success) {
      this.logger.warn('connection without a valid workspace refused');
      socket.disconnect(true);
      return;
    }
    socket.data.workspaceId = workspaceId.data;
  }

  /**
   * Join first, then fix the boundary, then replay up to it (ADR 0013). Joining first means an
   * event numbered in between is either in the replay or buffered by the client, never neither.
   */
  @SubscribeMessage('subscribe')
  async subscribe(@ConnectedSocket() socket: WorkspaceSocket, @MessageBody() body: unknown): Promise<Replay> {
    const { topic, cursor } = Subscribe.parse(body);
    const { workspaceId } = socket.data;
    await socket.join(roomOf(workspaceId, topic));
    return readInWorkspace(this.sql, workspaceId, async (tx) => {
      // RLS limits the max to this workspace's events, which is all the replay needs.
      const [row] = await tx<{ boundary: string }[]>`
        select coalesce(max(publication_seq), 0) as boundary from platform.outbox_event
      `;
      const boundary = row!.boundary;
      const rows = await tx<{ type: string; payload: Record<string, unknown>; seq: string }[]>`
        select type, payload, publication_seq as seq
        from platform.outbox_event
        where publication_seq > ${cursor} and publication_seq <= ${boundary}
          and type = any(${eventTypesOf(topic)})
        order by publication_seq
      `;
      return {
        boundary: Number(boundary),
        events: rows.map((r) => ({ topic, seq: Number(r.seq), type: r.type, payload: r.payload })),
      };
    });
  }
}

@Module({
  providers: [
    LiveGateway,
    { provide: PG_POOL, useFactory: () => new pg.Pool({ connectionString: loadConfig().DATABASE_URL, max: 2 }) },
  ],
})
export class LiveModule implements OnApplicationShutdown {
  constructor(@Inject(PG_POOL) private readonly pool: pg.Pool) {}

  async onApplicationShutdown() {
    await this.pool.end();
  }
}

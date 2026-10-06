import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  type OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import pg from 'pg';
import type { Server, Socket } from 'socket.io';
import { eventTypesOf, type LiveEvent, type Replay, roomOf, Subscribe } from '@spike/contracts';
import { readInWorkspace, readReplay, type Sql, WorkspaceId } from '@spike/platform';
import { loadConfig } from '../config.ts';
import { SQL } from '../database.module.ts';
import { toLiveEvent } from './live-event.ts';
import { PG_POOL } from './postgres-io.adapter.ts';

type WorkspaceSocket = Socket & { data: { workspaceId: WorkspaceId } };

@WebSocketGateway({ transports: ['websocket'] })
export class LiveGateway implements OnGatewayInit {
  @WebSocketServer() server!: Server;

  constructor(@Inject(SQL) private readonly sql: Sql) {}

  /**
   * The workspace is fixed once per connection, so a socket only joins its own workspace's rooms.
   * Refusing in middleware gives the client a connect_error, which it doesn't retry, instead of a
   * server-side disconnect it would reconnect from. The spike takes the workspace from the
   * handshake unauthenticated; the skeleton takes it from the session cookie.
   */
  afterInit(server: Server) {
    server.use((socket, next) => {
      const workspaceId = WorkspaceId.safeParse(socket.handshake.auth.workspaceId);
      if (!workspaceId.success) return next(new Error('workspace-required'));
      socket.data.workspaceId = workspaceId.data;
      next();
    });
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
    const replay = await readInWorkspace(this.sql, workspaceId, (tx) => readReplay(tx, eventTypesOf(topic), cursor));
    return {
      boundary: Number(replay.boundary),
      events: replay.events.map(toLiveEvent).filter((e): e is LiveEvent => e !== undefined),
    };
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

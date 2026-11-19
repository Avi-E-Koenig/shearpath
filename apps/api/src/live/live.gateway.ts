import { type BeforeApplicationShutdown, Inject, Logger } from '@nestjs/common';
import { ConnectedSocket, MessageBody, type OnGatewayInit, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import { LiveRefusal, LiveTopicName, MAX_REPLAY, maySubscribe, SubscribeReply, SubscribeRequest } from '@shearpath/contracts';
import { type Database, liveRoom, readInWorkspace, readReplay, WorkspaceId, workspaceStatus } from '@shearpath/platform';
import type { Server, Socket } from 'socket.io';
import { DATABASE } from '../database.ts';
import { WORKSPACE_COOKIE } from '../http/workspace.ts';
import { LiveLink } from './live-link.ts';

type LiveSocket = Socket<Record<string, never>, Record<string, never>, Record<string, never>, { workspaceId: WorkspaceId }>;

/** The workspace cookie from a handshake's Cookie header (ADR 0015: never the handshake's query). */
export function handshakeWorkspace(cookieHeader: string | undefined): WorkspaceId | undefined {
  for (const part of (cookieHeader ?? '').split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === WORKSPACE_COOKIE) {
      const parsed = WorkspaceId.safeParse(decodeURIComponent(value.join('=')));
      return parsed.success ? parsed.data : undefined;
    }
  }
  return undefined;
}

/**
 * Live updates (ADR 0013): browsers connect over WebSocket, the connection middleware fixes the
 * workspace from the session cookie, and `subscribe` joins a workspace-and-topic room the demo
 * role may see, then fixes the boundary and replays the topic from the client's cursor up to it.
 * The order matters: joining first means an event numbered after the boundary arrives live.
 * Events themselves come only from `events`, through the adapter.
 */
@WebSocketGateway({ transports: ['websocket'] })
export class LiveGateway implements OnGatewayInit, BeforeApplicationShutdown {
  private readonly logger = new Logger(LiveGateway.name);
  private server?: Server;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(LiveLink) private readonly link: LiveLink,
  ) {}

  afterInit(server: Server) {
    this.server = server;
    this.link.onLost(() => server.local.disconnectSockets(true));
    server.use((socket, next) => {
      this.admit(socket as LiveSocket).then(
        (refusal) => next(refusal ? new Error(refusal) : undefined),
        (error: Error) => {
          this.logger.error(`admitting a socket failed: ${error.message}`);
          next(new Error(LiveRefusal.enum['live-unavailable']));
        },
      );
    });
  }

  /**
   * Before the pools close: disconnect this replica's sockets and close the adapter, which gives
   * back its listening connection and stops its cleanup timer.
   */
  async beforeApplicationShutdown() {
    this.link.closing();
    this.server?.local.disconnectSockets(true);
    await this.server?.of('/').adapter.close();
  }

  /** Why the socket may not connect, if it may not. A refused socket gets connect_error and doesn't retry. */
  private async admit(socket: LiveSocket): Promise<LiveRefusal | undefined> {
    if (!this.link.listening) return 'live-unavailable';
    const workspaceId = handshakeWorkspace(socket.handshake.headers.cookie);
    if (!workspaceId) return 'workspace-required';
    const status = await workspaceStatus(this.db, workspaceId);
    if (status === 'unknown') return 'workspace-required';
    if (status === 'retired') return 'workspace-retired';
    socket.data.workspaceId = workspaceId;
    return undefined;
  }

  @SubscribeMessage('subscribe')
  async subscribe(@ConnectedSocket() socket: LiveSocket, @MessageBody() body: unknown): Promise<SubscribeReply> {
    const request = SubscribeRequest.safeParse(body);
    if (!request.success) return { outcome: 'invalid' };
    const { topic, cursor, role } = request.data;
    if (!maySubscribe(role, topic)) return { outcome: 'forbidden' };
    const { workspaceId } = socket.data;
    await socket.join(liveRoom(workspaceId, topic));
    const replay = await readInWorkspace(this.db, workspaceId, (tx) => readReplay(tx, { topic, cursor, limit: MAX_REPLAY }));
    if (!replay.complete) return { outcome: 'requery', boundary: replay.boundary };
    return { outcome: 'joined', boundary: replay.boundary, events: replay.events };
  }

  @SubscribeMessage('unsubscribe')
  async unsubscribe(@ConnectedSocket() socket: LiveSocket, @MessageBody() body: unknown): Promise<{ outcome: 'left' | 'invalid' }> {
    const topic = LiveTopicName.safeParse((body as { topic?: unknown } | undefined)?.topic);
    if (!topic.success) return { outcome: 'invalid' };
    await socket.leave(liveRoom(socket.data.workspaceId, topic.data));
    return { outcome: 'left' };
  }
}

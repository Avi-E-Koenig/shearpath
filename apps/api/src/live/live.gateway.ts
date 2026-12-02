import { type BeforeApplicationShutdown, Inject, Logger } from '@nestjs/common';
import { ConnectedSocket, MessageBody, type OnGatewayInit, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import { LiveRefusal, MAX_REPLAY, maySubscribe, type SubscribeReply, SubscribeRequest, type UnsubscribeReply, UnsubscribeRequest } from '@shearpath/contracts';
import { type Database, liveRoom, readInWorkspace, readReplay, WorkspaceId, workspaceStatus } from '@shearpath/platform';
import type { IncomingMessage } from 'node:http';
import type { Server, Socket } from 'socket.io';
import { DATABASE } from '../database.ts';
import { WORKSPACE_COOKIE } from '../http/workspace.ts';
import { LiveLink } from './live-link.ts';

type LiveSocket = Socket<
  Record<string, never>,
  Record<string, never>,
  Record<string, never>,
  {
    workspaceId: WorkspaceId;
    /** Per room, the latest subscribe or unsubscribe: a failed subscribe leaves only if it is still the latest. */
    rooms?: Map<string, number>;
    /** The workspace status read in flight, shared by the subscribes that arrive while it runs. */
    statusCheck?: Promise<Awaited<ReturnType<typeof workspaceStatus>>>;
  }
>;

/** Marks a subscribe or unsubscribe as the latest on its room, and returns its mark. */
function mark(socket: LiveSocket, room: string): number {
  const rooms = (socket.data.rooms ??= new Map());
  const next = (rooms.get(room) ?? 0) + 1;
  rooms.set(room, next);
  return next;
}

/** The workspace cookie from a handshake's Cookie header (ADR 0015: never the handshake's query). */
export function handshakeWorkspace(cookieHeader: string | undefined): WorkspaceId | undefined {
  for (const part of (cookieHeader ?? '').split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === WORKSPACE_COOKIE) {
      let decoded: string;
      try {
        decoded = decodeURIComponent(value.join('='));
      } catch {
        return undefined; // malformed percent-encoding: no workspace, as REST's cookie parser has it
      }
      const parsed = WorkspaceId.safeParse(decoded);
      return parsed.success ? parsed.data : undefined;
    }
  }
  return undefined;
}

/**
 * Whether a handshake comes from the web app's own origin. WebSocket upgrades skip CORS, so without
 * this a page on another site of the same registrable domain could open a socket that carries the
 * SameSite=Lax workspace cookie and read that workspace's live events. The web app and the api share
 * one origin behind the proxy, which forwards the browser's Host, so the Origin's host must equal it.
 * Browsers always send Origin on a WebSocket handshake; a client with none (no page to attack from)
 * is let through.
 */
export function sameOrigin(origin: string | undefined, host: string | undefined): boolean {
  if (origin === undefined) return true;
  try {
    return host !== undefined && new URL(origin).host === host.toLowerCase();
  } catch {
    return false; // "null" or a malformed Origin: not ours
  }
}

/**
 * Live updates (ADR 0013): browsers connect over WebSocket, the connection middleware fixes the
 * workspace from the session cookie, and `subscribe` joins a workspace-and-topic room the demo
 * role may see, then fixes the boundary and replays the topic from the client's cursor up to it.
 * The order matters: joining first means an event numbered after the boundary arrives live.
 * Events themselves come only from `events`, through the adapter.
 */
@WebSocketGateway({
  transports: ['websocket'],
  allowRequest: (request: IncomingMessage, callback: (error: string | null | undefined, success: boolean) => void) =>
    callback(null, sameOrigin(request.headers.origin, request.headers.host)),
})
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

  /** Why the socket may not connect, if it may not. A refused socket gets connect_error (see LiveRefusal). */
  private async admit(socket: LiveSocket): Promise<LiveRefusal | undefined> {
    if (!this.link.listening) return 'live-unavailable';
    const generation = this.link.generation;
    const workspaceId = handshakeWorkspace(socket.handshake.headers.cookie);
    if (!workspaceId) return 'workspace-required';
    const status = await workspaceStatus(this.db, workspaceId);
    if (status === 'unknown') return 'workspace-required';
    if (status === 'retired') return 'workspace-retired';
    // The connection lost meanwhile disconnected only the sockets already admitted: refuse this
    // one too, or it would stay connected past the gap.
    if (!this.link.listening || this.link.generation !== generation) return 'live-unavailable';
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
    // Retired since this socket connected (a demo reset): drop it. It reconnects, is refused with
    // workspace-retired, and rejoins the new workspace (ADR 0015). A role switch resubscribes every
    // topic at once: those subscribes share one read, while a later subscribe reads again.
    let status: Awaited<ReturnType<typeof workspaceStatus>>;
    try {
      status = await (socket.data.statusCheck ??= workspaceStatus(this.db, workspaceId).finally(() => {
        socket.data.statusCheck = undefined;
      }));
    } catch (error) {
      this.logger.warn(`subscribe to ${topic}: workspace check failed: ${String(error)}`);
      return { outcome: 'unavailable' };
    }
    if (status !== 'active') {
      socket.disconnect(true);
      return { outcome: 'unavailable' }; // never read: the socket is gone with it
    }
    const room = liveRoom(workspaceId, topic);
    const mine = mark(socket, room);
    await socket.join(room);
    let replay: Awaited<ReturnType<typeof readReplay>>;
    try {
      replay = await readInWorkspace(this.db, workspaceId, (tx) => readReplay(tx, { topic, cursor, limit: MAX_REPLAY }));
    } catch (error) {
      // Without its replay the room's live events would land past a gap: leave it, and say so;
      // unless a newer subscribe or unsubscribe on the room has decided since.
      if (socket.data.rooms?.get(room) === mine) await socket.leave(room);
      this.logger.warn(`replaying ${topic} failed: ${(error as Error).message}`);
      return { outcome: 'unavailable' };
    }
    if (!replay.complete) return { outcome: 'requery', boundary: replay.boundary };
    return { outcome: 'joined', boundary: replay.boundary, events: replay.events };
  }

  @SubscribeMessage('unsubscribe')
  async unsubscribe(@ConnectedSocket() socket: LiveSocket, @MessageBody() body: unknown): Promise<UnsubscribeReply> {
    const request = UnsubscribeRequest.safeParse(body);
    if (!request.success) return { outcome: 'invalid' };
    const room = liveRoom(socket.data.workspaceId, request.data.topic);
    mark(socket, room);
    await socket.leave(room);
    return { outcome: 'left' };
  }
}

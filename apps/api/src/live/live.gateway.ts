import { type BeforeApplicationShutdown, Inject, Logger } from '@nestjs/common';
import { ConnectedSocket, MessageBody, type OnGatewayConnection, type OnGatewayInit, SubscribeMessage, WebSocketGateway } from '@nestjs/websockets';
import { liveSessionIds } from '@shearpath/auth';
import { LiveRefusal, MAX_REPLAY, type Role, maySubscribe, type SubscribeReply, SubscribeRequest, type UnsubscribeReply, UnsubscribeRequest } from '@shearpath/contracts';
import { type Database, liveRoom, readInWorkspace, readReplay, type WorkspaceId, workspaceStatus } from '@shearpath/platform';
import type { IncomingMessage } from 'node:http';
import type { Server, Socket } from 'socket.io';
import { AUTH_DATABASE, DATABASE } from '../database.ts';
import { sameOrigin } from '../http/origin.ts';
import { cookieSession, heldRoles, SESSION_COOKIE, sessionSettings } from '../http/workspace.ts';
import { loadConfig } from '../config.ts';
import { LiveLink } from './live-link.ts';

type LiveSocket = Socket<
  Record<string, never>,
  Record<string, never>,
  Record<string, never>,
  {
    workspaceId: WorkspaceId;
    /** The session the socket connected with: revoking or expiring it disconnects the socket (ADR 0022). */
    sessionId: string;
    /** The roles the session held when the socket connected (ADR 0022). */
    roles: readonly Role[];
    /** Per room, the latest subscribe or unsubscribe: a failed subscribe leaves only if it is still the latest. */
    rooms?: Map<string, number>;
    /** The session and workspace check in flight, shared by the subscribes that arrive while it runs. */
    statusCheck?: Promise<Standing>;
  }
>;

/** Whether a socket may go on: its workspace's status, or `ended` if its session no longer is live. */
type Standing = Awaited<ReturnType<typeof workspaceStatus>> | 'ended';

/** The room of every socket on one session, on any replica: revoking the session empties it. */
const sessionRoom = (sessionId: string) => `session:${sessionId}`;

/** Marks a subscribe or unsubscribe as the latest on its room, and returns its mark. */
function mark(socket: LiveSocket, room: string): number {
  const rooms = (socket.data.rooms ??= new Map());
  const next = (rooms.get(room) ?? 0) + 1;
  rooms.set(room, next);
  return next;
}

/** The session cookie from a handshake's Cookie header (never the handshake's query). */
export function handshakeToken(cookieHeader: string | undefined): string | undefined {
  for (const part of (cookieHeader ?? '').split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === SESSION_COOKIE) {
      try {
        return decodeURIComponent(value.join('='));
      } catch {
        return undefined; // malformed percent-encoding: no session, as REST's cookie parser has it
      }
    }
  }
  return undefined;
}

/**
 * Live updates (ADR 0013): browsers connect over WebSocket, the connection middleware fixes the
 * workspace from the session the cookie names, and `subscribe` joins a workspace-and-topic room
 * the acting role may see, if the session holds that role, then fixes the boundary and replays
 * the topic from the client's cursor up to it. The order matters: joining first means an event numbered after the boundary arrives live.
 * Events themselves come only from `events`, through the adapter.
 */
@WebSocketGateway({
  transports: ['websocket'],
  allowRequest: (request: IncomingMessage, callback: (error: string | null | undefined, success: boolean) => void) =>
    callback(null, sameOrigin(request.headers.origin, request.headers.host)),
})
export class LiveGateway implements OnGatewayInit, OnGatewayConnection, BeforeApplicationShutdown {
  private readonly logger = new Logger(LiveGateway.name);
  private server?: Server;
  private sweep?: NodeJS.Timeout;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(AUTH_DATABASE) private readonly auth: Database,
    @Inject(LiveLink) private readonly link: LiveLink,
  ) {}

  afterInit(server: Server) {
    this.server = server;
    this.link.onLost(() => server.local.disconnectSockets(true));
    // Sessions also end by time, with no request to notice: check this replica's sockets now and then.
    this.sweep = setInterval(() => void this.dropEndedSessions(), loadConfig().LIVE_SESSION_CHECK_SECONDS * 1000);
    this.sweep.unref();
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
    clearInterval(this.sweep);
    this.link.closing();
    this.server?.local.disconnectSockets(true);
    await this.server?.of('/').adapter.close();
  }

  /** An admitted socket joins its session's room, so revoking the session reaches it on any replica. */
  async handleConnection(socket: LiveSocket) {
    await socket.join(sessionRoom(socket.data.sessionId));
  }

  /** Disconnects every socket on a session, on every replica: sign-out, at once (ADR 0022). */
  disconnectSession(sessionId: string) {
    this.server?.in(sessionRoom(sessionId)).disconnectSockets(true);
  }

  /** Disconnects this replica's sockets whose session expired, idled out or was revoked. */
  async dropEndedSessions(): Promise<void> {
    if (!this.server) return;
    const sockets = [...(this.server.of('/').sockets.values() as Iterable<LiveSocket>)];
    const ids = [...new Set(sockets.map((socket) => socket.data.sessionId).filter(Boolean))];
    try {
      const live = await liveSessionIds(this.auth, ids, sessionSettings().limits);
      for (const socket of sockets) if (socket.data.sessionId && !live.has(socket.data.sessionId)) socket.disconnect(true);
    } catch (error) {
      this.logger.warn(`checking open sockets' sessions failed: ${(error as Error).message}`);
    }
  }

  /** Why the socket may not connect, if it may not. A refused socket gets connect_error (see LiveRefusal). */
  private async admit(socket: LiveSocket): Promise<LiveRefusal | undefined> {
    if (!this.link.listening) return 'live-unavailable';
    const generation = this.link.generation;
    // A socket isn't use: connecting doesn't keep a shared device's session alive.
    const session = await cookieSession(this.auth, handshakeToken(socket.handshake.headers.cookie), { touch: false });
    if (!session) return sessionSettings().demoMode ? 'workspace-required' : 'session-required';
    if (session.mustChangePassword) return 'password-change-required';
    const { workspaceId } = session;
    if (workspaceId === null) return 'workspace-choice-required';
    const status = await workspaceStatus(this.db, workspaceId);
    if (status === 'unknown') return session.userId === null ? 'workspace-required' : 'session-required';
    if (status === 'retired') return 'workspace-retired';
    // The connection lost meanwhile disconnected only the sockets already admitted: refuse this
    // one too, or it would stay connected past the gap.
    if (!this.link.listening || this.link.generation !== generation) return 'live-unavailable';
    socket.data.workspaceId = workspaceId;
    socket.data.sessionId = session.id;
    socket.data.roles = heldRoles(session);
    return undefined;
  }

  @SubscribeMessage('subscribe')
  async subscribe(@ConnectedSocket() socket: LiveSocket, @MessageBody() body: unknown): Promise<SubscribeReply> {
    const request = SubscribeRequest.safeParse(body);
    if (!request.success) return { outcome: 'invalid' };
    const { topic, cursor, role } = request.data;
    // A role the session doesn't hold, or a topic that role may not see (ADR 0022, ADR 0013).
    if (!socket.data.roles.includes(role) || !maySubscribe(role, topic)) return { outcome: 'forbidden' };
    const { workspaceId } = socket.data;
    // Retired since this socket connected (a demo reset), or its session ended: drop it. It
    // reconnects and is refused, with workspace-retired (and rejoins the new workspace, ADR 0015) or
    // with the session's refusal. A role switch resubscribes every topic at once: those subscribes
    // share one read, while a later subscribe reads again.
    let standing: Standing;
    try {
      standing = await (socket.data.statusCheck ??= this.standing(socket).finally(() => {
        socket.data.statusCheck = undefined;
      }));
    } catch (error) {
      this.logger.warn(`subscribe to ${topic}: workspace check failed: ${String(error)}`);
      return { outcome: 'unavailable' };
    }
    if (standing !== 'active') {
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

  private async standing(socket: LiveSocket): Promise<Standing> {
    const [status, live] = await Promise.all([
      workspaceStatus(this.db, socket.data.workspaceId),
      liveSessionIds(this.auth, [socket.data.sessionId], sessionSettings().limits),
    ]);
    return live.has(socket.data.sessionId) ? status : 'ended';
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

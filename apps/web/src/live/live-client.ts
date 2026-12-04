import { type DemoRole, LiveEnvelope, type LiveTopic, maySubscribe, type SubscribeReply, type SubscribeRequest } from '@shearpath/contracts';

// The browser's side of live updates (ADR 0013). Per topic: join, buffer live events while the
// gateway fixes the boundary and replays, apply the replay, then the buffered events above the
// boundary, then live ones; anything at or below the applied cursor is a duplicate and is dropped.
// A topic loaded for the first time has no cursor: the gateway answers `requery`, the view loads it
// over REST, and the boundary becomes the cursor. After a disconnect every topic joins again from
// its cursor.

/** What a view does with its topic. */
export interface TopicHandler {
  /** One event, in order, exactly once. */
  apply(envelope: LiveEnvelope): void;
  /** Load the topic's state over REST: everything up to the boundary the gateway just fixed. */
  requery(): Promise<void>;
}

/** The part of a socket.io-client Socket the live client uses. */
export interface LiveSocket {
  readonly connected: boolean;
  connect(): void;
  disconnect(): void;
  on(event: string, listener: (...args: never[]) => void): void;
  timeout(ms: number): { emitWithAck(event: string, payload: unknown): Promise<unknown> };
}

export type LiveStatus = 'connecting' | 'live' | 'offline';

interface Topic {
  readonly name: LiveTopic;
  readonly handlers: Set<TopicHandler>;
  cursor?: number;
  /** Live events that arrived while joining, applied once the replay is. */
  buffer?: LiveEnvelope[];
  joined: boolean;
  /** Bumped on each join: a reply to an earlier join is ignored. */
  attempt: number;
  failures: number;
  retry?: ReturnType<typeof setTimeout>;
}

export interface LiveClientOptions {
  /** Re-establishes the session (GET /api/v1/session) after a workspace refusal. */
  rejoinWorkspace(): Promise<void>;
  /** Delay before trying again, by consecutive failures. */
  backoffMs?: (failures: number) => number;
  ackTimeoutMs?: number;
  onStatus?: (status: LiveStatus) => void;
}

const defaultBackoff = (failures: number) => Math.min(500 * 2 ** failures, 10_000);

export class LiveClient {
  private readonly topics = new Map<LiveTopic, Topic>();
  private role: DemoRole;
  private failures = 0;
  private retry?: ReturnType<typeof setTimeout>;
  private stopped = false;

  constructor(
    private readonly socket: LiveSocket,
    role: DemoRole,
    private readonly options: LiveClientOptions,
  ) {
    this.role = role;
    socket.on('connect', () => {
      this.failures = 0;
      this.status('live');
      for (const topic of this.topics.values()) void this.join(topic);
    });
    socket.on('disconnect', (reason: string) => {
      for (const topic of this.topics.values()) this.leaveLocally(topic);
      this.status('offline');
      // The server disconnected us (its adapter connection was lost): socket.io won't reconnect.
      if (reason === 'io server disconnect') this.later(() => this.socket.connect());
    });
    socket.on('connect_error', (error: Error) => {
      this.status('offline');
      // A refusal from the gateway's middleware stops socket.io's own reconnection.
      if (['workspace-required', 'workspace-retired', 'session-required', 'password-change-required', 'workspace-choice-required'].includes(error.message)) {
        this.resetCursors();
        this.later(async () => {
          await this.options.rejoinWorkspace();
          this.socket.connect();
        });
      } else if (error.message === 'live-unavailable') {
        this.later(() => this.socket.connect());
      }
    });
    socket.on('live', (raw: unknown) => this.receive(raw));
    this.status('connecting');
    socket.connect();
  }

  /** Follows `topic` with `handler` until the returned function is called. */
  follow(name: LiveTopic, handler: TopicHandler): () => void {
    let topic = this.topics.get(name);
    if (!topic) {
      topic = { name, handlers: new Set(), joined: false, attempt: 0, failures: 0 };
      this.topics.set(name, topic);
      topic.handlers.add(handler);
      if (this.socket.connected) void this.join(topic);
    } else {
      topic.handlers.add(handler);
      // The topic is loaded, or loading, without this handler: it loads its own view once.
      void handler.requery().catch(() => undefined);
    }
    const followed = topic;
    return () => {
      followed.handlers.delete(handler);
      if (followed.handlers.size > 0 || this.topics.get(name) !== followed) return;
      this.topics.delete(name);
      followed.attempt++;
      clearTimeout(followed.retry);
      if (this.socket.connected) void this.socket.timeout(this.ackTimeout).emitWithAck('unsubscribe', { topic: name }).catch(() => undefined);
    };
  }

  /** The demo role changed: rejoin every topic under it (ADR 0007). */
  setRole(role: DemoRole) {
    if (role === this.role) return;
    this.role = role;
    if (!this.socket.connected) return;
    for (const topic of this.topics.values()) void this.join(topic);
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retry);
    for (const topic of this.topics.values()) clearTimeout(topic.retry);
    this.socket.disconnect();
  }

  private get ackTimeout() {
    return this.options.ackTimeoutMs ?? 10_000;
  }

  private async join(topic: Topic) {
    const attempt = ++topic.attempt;
    topic.joined = false;
    topic.buffer = [];
    if (!maySubscribe(this.role, topic.name)) {
      // Not live under this role (its views still show it as loaded): leave the room it may be in.
      topic.buffer = undefined;
      void this.socket.timeout(this.ackTimeout).emitWithAck('unsubscribe', { topic: topic.name }).catch(() => undefined);
      return;
    }
    const request: SubscribeRequest = { topic: topic.name, cursor: topic.cursor, role: this.role };
    let reply: SubscribeReply;
    try {
      reply = (await this.socket.timeout(this.ackTimeout).emitWithAck('subscribe', request)) as SubscribeReply;
    } catch {
      return this.joinAgain(topic, attempt);
    }
    if (attempt !== topic.attempt) return;
    switch (reply.outcome) {
      case 'joined':
        for (const event of reply.events) this.apply(topic, event);
        break;
      case 'requery':
        try {
          await Promise.all([...topic.handlers].map((handler) => handler.requery()));
        } catch {
          return this.joinAgain(topic, attempt);
        }
        if (attempt !== topic.attempt) return;
        topic.cursor = reply.boundary;
        break;
      case 'unavailable':
        return this.joinAgain(topic, attempt);
      default:
        topic.buffer = undefined;
        return;
    }
    const buffered = topic.buffer ?? [];
    topic.buffer = undefined;
    topic.joined = true;
    topic.failures = 0;
    for (const event of buffered) this.apply(topic, event);
  }

  private joinAgain(topic: Topic, attempt: number) {
    if (attempt !== topic.attempt || this.stopped) return;
    topic.buffer = undefined;
    clearTimeout(topic.retry);
    topic.retry = setTimeout(() => {
      if (attempt === topic.attempt && this.socket.connected && this.topics.get(topic.name) === topic) void this.join(topic);
    }, this.backoff(topic.failures++));
  }

  private receive(raw: unknown) {
    const parsed = LiveEnvelope.safeParse(raw);
    if (!parsed.success) return;
    const topic = this.topics.get(parsed.data.topic as LiveTopic);
    if (!topic) return;
    if (topic.buffer) topic.buffer.push(parsed.data);
    else if (topic.joined) this.apply(topic, parsed.data);
  }

  private apply(topic: Topic, event: LiveEnvelope) {
    if (topic.cursor !== undefined && event.seq <= topic.cursor) return;
    topic.cursor = event.seq;
    for (const handler of topic.handlers) handler.apply(event);
  }

  private leaveLocally(topic: Topic) {
    topic.attempt++;
    clearTimeout(topic.retry);
    topic.joined = false;
    topic.buffer = undefined;
  }

  /** Another workspace's state has nothing to do with these cursors: every topic loads again. */
  private resetCursors() {
    for (const topic of this.topics.values()) topic.cursor = undefined;
  }

  private later(action: () => void | Promise<void>) {
    if (this.stopped) return;
    clearTimeout(this.retry);
    const delay = this.backoff(this.failures++);
    this.retry = setTimeout(() => {
      if (this.stopped) return;
      Promise.resolve(action()).catch(() => this.later(action));
    }, delay);
  }

  private backoff(failures: number) {
    return (this.options.backoffMs ?? defaultBackoff)(failures);
  }

  private status(status: LiveStatus) {
    this.options.onStatus?.(status);
  }
}

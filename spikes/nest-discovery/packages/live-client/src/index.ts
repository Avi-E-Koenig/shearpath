import { io, type Socket } from 'socket.io-client';
import { LiveEvent, Replay, type Topic } from '@spike/contracts';

export interface LiveSubscription {
  /** The last publication_seq applied; events at or below it are duplicates. */
  readonly cursor: number;
  readonly applied: LiveEvent[];
  readonly duplicatesDropped: number;
  /** How many applied events came from a replay rather than live. */
  readonly replayed: number;
}

/** What a subscription needs from a socket; a fake one drives the unit tests. */
export interface SubscribeChannel {
  emitWithAck(event: 'subscribe', body: { topic: Topic; cursor: number }): Promise<unknown>;
}

export interface LiveClientOptions {
  /** A socket to use instead of connecting to `url`; tests pass a fake. */
  socket?: Socket;
  /** Told about a resume that failed on reconnect; the next connection retries it. */
  onResumeError?: (topic: Topic, error: unknown) => void;
}

/**
 * A Socket.IO client for one workspace, WebSocket transport only (ADR 0013). Every (re)connection
 * resumes each topic from its cursor before live events are trusted again, whatever caused the
 * drop: a network failure, or a server-side disconnect, which doesn't reconnect by itself.
 */
export class LiveClient {
  readonly socket: Socket;
  /** Resumes that failed on reconnect. Each one leaves its topic buffering until the next succeeds. */
  readonly resumeErrors: { topic: Topic; error: unknown }[] = [];
  private readonly subscriptions = new Map<Topic, Subscription>();
  private connectedBefore = false;

  constructor(url: string, workspaceId: string, options: LiveClientOptions = {}) {
    this.socket =
      options.socket ?? io(url, { transports: ['websocket'], auth: { workspaceId }, reconnectionDelay: 100 });
    this.socket.on('event', (raw: unknown) => {
      const event = LiveEvent.parse(raw);
      this.subscriptions.get(event.topic)?.receive(event);
    });
    this.socket.on('connect', () => {
      if (this.connectedBefore) {
        for (const [topic, subscription] of this.subscriptions) {
          // Nobody awaits an automatic resume, so its failure is caught here; otherwise Node would
          // exit on the unhandled rejection. The topic keeps buffering, and the next connection
          // resumes it from the cursor.
          subscription.resume().catch((error: unknown) => {
            this.resumeErrors.push({ topic, error });
            options.onResumeError?.(topic, error);
          });
        }
      }
      this.connectedBefore = true;
    });
    this.socket.on('disconnect', (reason) => {
      if (reason === 'io server disconnect') this.socket.connect();
    });
  }

  async subscribe(topic: Topic, cursor = 0): Promise<LiveSubscription> {
    const subscription = new Subscription(this.socket, topic, cursor);
    this.subscriptions.set(topic, subscription);
    await subscription.resume();
    return subscription;
  }

  close() {
    this.socket.close();
  }
}

/**
 * One topic's cursor. To subscribe or resume it buffers live events, applies the replay up to the
 * gateway's boundary, then the buffer in order, and only then applies live events directly. Every
 * event goes through one cursor check, so a duplicate from a resend or the replay is dropped.
 */
export class Subscription implements LiveSubscription {
  cursor: number;
  readonly applied: LiveEvent[] = [];
  duplicatesDropped = 0;
  replayed = 0;
  private buffer: LiveEvent[] | null = null;
  private resuming: Promise<void> = Promise.resolve();
  private readonly channel: SubscribeChannel;
  private readonly topic: Topic;

  constructor(channel: SubscribeChannel, topic: Topic, cursor: number) {
    this.channel = channel;
    this.topic = topic;
    this.cursor = cursor;
  }

  receive(event: LiveEvent) {
    if (this.buffer) this.buffer.push(event);
    else this.apply(event);
  }

  /**
   * Resumes one at a time. A resume that fails, for example because the connection dropped
   * mid-replay, keeps buffering and doesn't block the next one, which the reconnect triggers.
   */
  resume(): Promise<void> {
    // Buffer from this moment, not from when the chained replay starts.
    this.buffer ??= [];
    const run = this.resuming.catch(() => {}).then(() => this.replayFromCursor());
    this.resuming = run;
    return run;
  }

  private async replayFromCursor() {
    this.buffer ??= [];
    const replay = Replay.parse(await this.channel.emitWithAck('subscribe', { topic: this.topic, cursor: this.cursor }));
    for (const event of replay.events) if (this.apply(event)) this.replayed++;
    const buffered = (this.buffer ?? []).sort((a, b) => a.seq - b.seq);
    this.buffer = null;
    for (const event of buffered) this.apply(event);
  }

  private apply(event: LiveEvent): boolean {
    if (event.seq <= this.cursor) {
      this.duplicatesDropped++;
      return false;
    }
    this.applied.push(event);
    this.cursor = event.seq;
    return true;
  }
}

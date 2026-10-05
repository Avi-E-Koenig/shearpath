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

/**
 * A Socket.IO client for one workspace, WebSocket transport only (ADR 0013). To subscribe or
 * resume it joins and buffers live events, gets the replay up to the gateway's boundary, applies
 * the replay and then the buffer in order, and only then applies live events directly. Every
 * event goes through one cursor check, so a duplicate from a resend or the replay is dropped.
 */
export class LiveClient {
  readonly socket: Socket;
  private readonly subscriptions = new Map<Topic, Subscription>();

  constructor(url: string, workspaceId: string) {
    this.socket = io(url, { transports: ['websocket'], auth: { workspaceId }, reconnectionDelay: 100 });
    this.socket.on('event', (raw: unknown) => {
      const event = LiveEvent.parse(raw);
      this.subscriptions.get(event.topic)?.receive(event);
    });
    // Resume every topic from its cursor after any reconnect, before trusting live events again.
    this.socket.io.on('reconnect', () => {
      for (const subscription of this.subscriptions.values()) void subscription.resume();
    });
    // A server-side disconnect doesn't reconnect by itself (ADR 0013); do it explicitly.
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

class Subscription implements LiveSubscription {
  cursor: number;
  readonly applied: LiveEvent[] = [];
  duplicatesDropped = 0;
  replayed = 0;
  private buffer: LiveEvent[] | null = null;
  private resuming: Promise<void> = Promise.resolve();
  private readonly socket: Socket;
  private readonly topic: Topic;

  constructor(socket: Socket, topic: Topic, cursor: number) {
    this.socket = socket;
    this.topic = topic;
    this.cursor = cursor;
  }

  receive(event: LiveEvent) {
    if (this.buffer) this.buffer.push(event);
    else this.apply(event);
  }

  /** Resumes one at a time: a reconnect during a resume waits for it, then replays again. */
  resume(): Promise<void> {
    this.resuming = this.resuming.then(() => this.replayFromCursor());
    return this.resuming;
  }

  private async replayFromCursor() {
    this.buffer = [];
    const replay = Replay.parse(await this.socket.emitWithAck('subscribe', { topic: this.topic, cursor: this.cursor }));
    for (const event of replay.events) if (this.apply(event)) this.replayed++;
    const buffered = this.buffer.sort((a, b) => a.seq - b.seq);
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

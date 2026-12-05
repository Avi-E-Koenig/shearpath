import type { LiveEnvelope, SubscribeReply, SubscribeRequest } from '@shearpath/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveClient, type LiveSocket, type TopicHandler } from './live-client.ts';

// The live client against a scripted socket: the order of join, replay, buffered and live events
// (ADR 0013), and what it does on each kind of disconnect or refusal.

type Listener = (...args: never[]) => void;

/** A socket whose acks the test answers, one request at a time. */
class FakeSocket implements LiveSocket {
  connected = false;
  connects = 0;
  readonly requests: { event: string; payload: unknown; answer(reply: unknown): void; fail(): void }[] = [];
  private readonly listeners = new Map<string, Listener[]>();

  connect() {
    this.connects++;
  }
  disconnect() {
    this.connected = false;
  }
  on(event: string, listener: Listener) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
  }
  timeout() {
    return {
      emitWithAck: (event: string, payload: unknown) =>
        new Promise<unknown>((resolve, reject) => this.requests.push({ event, payload, answer: resolve, fail: () => reject(new Error('timeout')) })),
    };
  }
  emit(event: string, ...args: unknown[]) {
    for (const listener of this.listeners.get(event) ?? []) (listener as (...a: unknown[]) => void)(...args);
  }
  opened() {
    this.connected = true;
    this.emit('connect');
  }
  dropped(reason: string) {
    this.connected = false;
    this.emit('disconnect', reason);
  }
  /** The latest unanswered subscribe. */
  subscribe() {
    const request = this.requests.findLast((r) => r.event === 'subscribe');
    if (!request) throw new Error('no subscribe sent');
    this.requests.splice(this.requests.indexOf(request), 1);
    return { request: request.payload as SubscribeRequest, answer: (reply: SubscribeReply) => request.answer(reply) };
  }
}

const envelope = (seq: number, topic = 'stock'): LiveEnvelope => ({ topic, seq, type: 'IntakeRecorded', version: 1, payload: {} });

function handler() {
  const applied: number[] = [];
  let loads = 0;
  let release: () => void = () => undefined;
  const view: TopicHandler & { applied: number[]; loads: () => number; loaded: () => void } = {
    applied,
    loads: () => loads,
    apply: (event) => applied.push(event.seq),
    requery: () => {
      loads++;
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    },
    loaded: () => release(),
  };
  return view;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

let socket: FakeSocket;
let client: LiveClient;
const rejoinWorkspace = vi.fn(async () => undefined);

beforeEach(() => {
  socket = new FakeSocket();
  client = new LiveClient(socket, 'planner', { rejoinWorkspace, backoffMs: () => 10 });
  rejoinWorkspace.mockClear();
});

afterEach(() => {
  client.stop();
  vi.useRealTimers();
});

describe('a topic loaded for the first time', () => {
  it('subscribes without a cursor, loads over REST, then applies only what came after the boundary', async () => {
    socket.opened();
    const view = handler();
    client.follow('stock', view);
    const { request, answer } = socket.subscribe();
    expect(request).toEqual({ topic: 'stock', cursor: undefined, role: 'planner' });

    socket.emit('live', envelope(9)); // sent between the join and the boundary: in the REST load
    answer({ outcome: 'requery', boundary: 10 });
    await settle();
    socket.emit('live', envelope(11)); // arrives while REST loads
    expect(view.loads()).toBe(1);
    expect(view.applied).toEqual([]);
    view.loaded();
    await settle();
    socket.emit('live', envelope(11)); // a duplicate
    socket.emit('live', envelope(12));
    expect(view.applied).toEqual([11, 12]);
  });
});

describe('resuming from a cursor', () => {
  async function following() {
    socket.opened();
    const view = handler();
    client.follow('stock', view);
    socket.subscribe().answer({ outcome: 'requery', boundary: 10 });
    await settle();
    view.loaded();
    await settle();
    return view;
  }

  it('after the server disconnects it: reconnects, replays from the cursor, applies each event once and in order', async () => {
    const view = await following();
    socket.emit('live', envelope(11));
    socket.dropped('io server disconnect');
    await vi.waitFor(() => expect(socket.connects).toBe(2));
    socket.opened();

    const { request, answer } = socket.subscribe();
    expect(request.cursor).toBe(11);
    // 13 arrives during subscription setup and is in the replay too; 15 arrives during the replay.
    socket.emit('live', envelope(13));
    socket.emit('live', envelope(15));
    answer({ outcome: 'joined', boundary: 14, events: [envelope(12), envelope(13), envelope(14)] });
    await settle();
    socket.emit('live', envelope(15));
    socket.emit('live', envelope(16));
    expect(view.applied).toEqual([11, 12, 13, 14, 15, 16]);
  });

  it('ignores live events for a topic it has left, and after a transport drop waits for socket.io to reconnect', async () => {
    const view = await following();
    socket.dropped('transport close');
    socket.emit('live', envelope(11));
    await settle();
    expect(socket.connects).toBe(1); // socket.io's own reconnection handles this one
    expect(view.applied).toEqual([]);
  });

  it('retries a join the gateway could not serve', async () => {
    const view = await following();
    socket.dropped('io server disconnect');
    await vi.waitFor(() => expect(socket.connects).toBe(2));
    socket.opened();
    socket.subscribe().answer({ outcome: 'unavailable' });
    await vi.waitFor(() => expect(socket.requests.some((r) => r.event === 'subscribe')).toBe(true));
    const { request, answer } = socket.subscribe();
    expect(request.cursor).toBe(10);
    answer({ outcome: 'joined', boundary: 11, events: [envelope(11)] });
    await settle();
    expect(view.applied).toEqual([11]);
  });
});

describe('refusals', () => {
  it('connects again after live-unavailable', async () => {
    socket.emit('connect_error', new Error('live-unavailable'));
    await vi.waitFor(() => expect(socket.connects).toBe(2));
  });

  it('rejoins a workspace after workspace-retired, then loads every topic afresh', async () => {
    socket.opened();
    const view = handler();
    client.follow('stock', view);
    socket.subscribe().answer({ outcome: 'requery', boundary: 10 });
    await settle();
    view.loaded();
    await settle();

    socket.dropped('io server disconnect');
    socket.emit('connect_error', new Error('workspace-retired'));
    await vi.waitFor(() => expect(rejoinWorkspace).toHaveBeenCalled());
    await vi.waitFor(() => expect(socket.connects).toBeGreaterThanOrEqual(2));
    socket.opened();
    expect(socket.subscribe().request.cursor).toBeUndefined();
  });
});

describe('roles', () => {
  it('subscribes only to topics the role may see, and rejoins under a new role', async () => {
    socket.opened();
    client.follow('stock', handler());
    expect(socket.subscribe().request.role).toBe('planner');
    client.setRole('operator');
    await settle();
    expect(socket.requests.filter((r) => r.event === 'subscribe')).toEqual([]);
    // It leaves the room it was in under the earlier role.
    expect(socket.requests.filter((r) => r.event === 'unsubscribe').map((r) => r.payload)).toEqual([{ topic: 'stock' }]);
    client.setRole('warehouse');
    expect(socket.subscribe().request.role).toBe('warehouse');
  });
});

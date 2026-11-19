import { EventEmitter } from 'node:events';
import type pg from 'pg';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type ListenerEvents, SILENCE_MS, watchListener } from '../src/live/live-link.ts';

// The adapter's listener connection as LiveLink watches it, with a stand-in pool: what the
// adapter (0.5) leaves undone when that connection fails, and the watchdog for a silent one.

/** A pooled client stand-in: LISTEN resolves or rejects when told to. */
class FakeClient extends EventEmitter {
  released: (Error | boolean | undefined)[] = [];
  destroyed = false;
  connection = { stream: { destroy: () => this.die() } };
  private pending?: { resolve: () => void; reject: (error: Error) => void };

  query() {
    return new Promise<void>((resolve, reject) => {
      this.pending = { resolve, reject };
    });
  }
  release(error?: Error | boolean) {
    this.released.push(error);
  }
  listen() {
    this.pending?.resolve();
  }
  /** The connection drops: pg rejects the query in flight and ends the client. */
  die() {
    this.destroyed = true;
    this.pending?.reject(new Error('Connection terminated'));
    this.emit('end');
  }
}

function setup() {
  const clients: FakeClient[] = [];
  const pool = {
    connect: async () => {
      const client = new FakeClient();
      clients.push(client);
      return client;
    },
  } as unknown as pg.Pool;
  const events = { listening: vi.fn(), lost: vi.fn(), warn: vi.fn() } satisfies ListenerEvents;
  return { clients, events, listener: watchListener(pool, events) };
}

/** What the adapter does with a listener: `end` handler first, then LISTEN. */
async function adapterListens(listener: pg.Pool, onEnd = () => undefined) {
  const client = await listener.connect();
  client.on('end', onEnd);
  const listened = client.query('LISTEN "socket.io#/"').then(
    () => true,
    () => false,
  );
  return { client, listened };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

afterEach(() => {
  vi.useRealTimers();
});

describe('the listener connection', () => {
  it('reports listening once LISTEN succeeds, and lost when the connection ends', async () => {
    const { clients, events, listener } = setup();
    const { listened } = await adapterListens(listener);
    clients[0]!.listen();
    expect(await listened).toBe(true);
    expect(events.listening).toHaveBeenCalledOnce();

    clients[0]!.die();
    expect(events.lost).toHaveBeenCalledOnce();
    expect(clients[0]!.released).toHaveLength(1);
    expect(clients[0]!.released[0]).toBeInstanceOf(Error);
  });

  it('gives back a connection that dies during its LISTEN, once, without reporting a loss', async () => {
    const { clients, events, listener } = setup();
    const { listened } = await adapterListens(listener);
    clients[0]!.die();
    expect(await listened).toBe(false);
    await flush();
    expect(clients[0]!.released).toHaveLength(1);
    expect(events.lost).not.toHaveBeenCalled();
  });

  it('gives back a connection whose LISTEN fails while it stays open', async () => {
    const { clients, listener } = setup();
    const { client, listened } = await adapterListens(listener);
    (client as unknown as FakeClient)['pending']!.reject(new Error('permission denied'));
    expect(await listened).toBe(false);
    await flush();
    expect(clients[0]!.released).toHaveLength(1);
  });

  it('gives back the earlier listener, without its end handler, when the adapter reconnects twice', async () => {
    const { clients, events, listener } = setup();
    const firstEnd = vi.fn();
    const first = await adapterListens(listener, firstEnd);
    clients[0]!.listen();
    await first.listened;
    const second = await adapterListens(listener);
    clients[1]!.listen();
    await second.listened;

    expect(clients[0]!.released).toHaveLength(1);
    expect(clients[0]!.listenerCount('end')).toBe(0);
    expect(firstEnd).not.toHaveBeenCalled();
    expect(clients[1]!.released).toHaveLength(0);
    expect(events.lost).not.toHaveBeenCalled();
  });

  it('gives a released listener back as the adapter asked, and restores the client for the pool', async () => {
    const { clients, listener } = setup();
    const { client, listened } = await adapterListens(listener);
    clients[0]!.listen();
    await listened;
    client.release();
    expect(clients[0]!.released).toEqual([undefined]);
    expect(client.query).toBe(FakeClient.prototype.query);
  });

  it('drops a listener that hears nothing for SILENCE_MS', async () => {
    vi.useFakeTimers();
    const { clients, events, listener } = setup();
    const { listened } = await adapterListens(listener);
    clients[0]!.listen();
    await listened;

    vi.advanceTimersByTime(SILENCE_MS / 2);
    clients[0]!.emit('notification', { channel: 'socket.io#/', payload: '{}' });
    vi.advanceTimersByTime(SILENCE_MS - 1000);
    expect(clients[0]!.destroyed).toBe(false);

    vi.advanceTimersByTime(SILENCE_MS);
    expect(clients[0]!.destroyed).toBe(true);
    expect(events.lost).toHaveBeenCalledOnce();
  });
});

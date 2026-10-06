import { EventEmitter } from 'node:events';
import type { Socket } from 'socket.io-client';
import { describe, expect, it } from 'vitest';
import type { LiveEvent, Replay } from '@spike/contracts';
import { LiveClient } from '../src/index.ts';

const event = (seq: number): LiveEvent => ({ topic: 'stock', seq, type: 'ReservationMade', payload: { seq } });

/** Just enough of a Socket.IO socket: its own events, the manager's, and acknowledgements the test answers. */
class FakeSocket extends EventEmitter {
  readonly io = new EventEmitter();
  readonly acks: { resolve: (r: Replay) => void; reject: (e: Error) => void }[] = [];
  emitWithAck(): Promise<unknown> {
    return new Promise((resolve, reject) => this.acks.push({ resolve: resolve as never, reject }));
  }
  connect() {}
  close() {}
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('LiveClient resuming on reconnect', () => {
  it('survives a reconnect whose replay fails, and catches up on the next one', async () => {
    // In Node an unhandled rejection exits the process; record any instead.
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    const socket = new FakeSocket();
    const failures: unknown[] = [];
    const client = new LiveClient('http://unused', 'workspace', {
      socket: socket as unknown as Socket,
      onResumeError: (_topic, error) => failures.push(error),
    });
    socket.emit('connect');

    // The first subscribe succeeds.
    const subscribing = client.subscribe('stock');
    await flush();
    socket.acks[0]!.resolve({ boundary: 1, events: [event(1)] });
    const stock = await subscribing;

    // A reconnect starts a resume, and the connection drops again before its replay arrives.
    socket.emit('connect');
    await flush();
    socket.acks[1]!.reject(new Error('socket has been disconnected'));
    await flush();
    expect(failures).toEqual([new Error('socket has been disconnected')]);

    // Still buffering: a live event isn't applied out of order.
    socket.emit('event', event(3));
    expect(stock.applied.map((e) => e.seq)).toEqual([1]);

    // The next reconnect replays from the cursor, then applies the buffered event.
    socket.emit('connect');
    await flush();
    socket.acks[2]!.resolve({ boundary: 2, events: [event(2)] });
    await flush();
    expect(stock.applied.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(stock.duplicatesDropped).toBe(0);
    process.off('unhandledRejection', onUnhandled);
    expect(unhandled).toEqual([]);
  });
});

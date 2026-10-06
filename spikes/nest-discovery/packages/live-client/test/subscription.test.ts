import { describe, expect, it } from 'vitest';
import type { LiveEvent, Replay } from '@spike/contracts';
import { type SubscribeChannel, Subscription } from '../src/index.ts';

const event = (seq: number): LiveEvent => ({ topic: 'stock', seq, type: 'ReservationMade', payload: { seq } });

/** A channel whose subscribe answer the test releases by hand, so live events can arrive mid-replay. */
function pendingChannel() {
  const answers: { resolve: (r: Replay) => void; reject: (e: Error) => void }[] = [];
  const channel: SubscribeChannel = {
    emitWithAck: () => new Promise((resolve, reject) => answers.push({ resolve: resolve as never, reject })),
  };
  return { channel, answers };
}

describe('a subscription resuming from its cursor', () => {
  it('buffers live events during the replay, then applies them above the boundary in order', async () => {
    const { channel, answers } = pendingChannel();
    const subscription = new Subscription(channel, 'stock', 2);
    const resumed = subscription.resume();

    // Live events arrive before the replay answer: one inside the replayed range, two after it,
    // out of order, plus one the client already had.
    subscription.receive(event(6));
    subscription.receive(event(4));
    subscription.receive(event(5));
    subscription.receive(event(2));
    while (answers.length < 1) await new Promise((r) => setTimeout(r, 1));
    answers[0]!.resolve({ boundary: 4, events: [event(3), event(4)] });
    await resumed;

    expect(subscription.applied.map((e) => e.seq)).toEqual([3, 4, 5, 6]);
    expect(subscription.replayed).toBe(2);
    expect(subscription.duplicatesDropped).toBe(2); // 4 from the buffer, and 2
    subscription.receive(event(7)); // now live
    expect(subscription.cursor).toBe(7);
  });

  it("doesn't get stuck when a resume fails mid-replay; the next resume replays again", async () => {
    const { channel, answers } = pendingChannel();
    const subscription = new Subscription(channel, 'stock', 0);

    const failed = subscription.resume();
    while (answers.length < 1) await new Promise((r) => setTimeout(r, 1));
    answers[0]!.reject(new Error('socket has been disconnected'));
    await expect(failed).rejects.toThrow('disconnected');
    subscription.receive(event(2)); // still buffered, not applied out of order

    const retried = subscription.resume();
    while (answers.length < 2) await new Promise((r) => setTimeout(r, 1));
    answers[1]!.resolve({ boundary: 2, events: [event(1), event(2)] });
    await retried;

    expect(subscription.applied.map((e) => e.seq)).toEqual([1, 2]);
  });
});

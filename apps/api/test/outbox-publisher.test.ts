import { Test } from '@nestjs/testing';
import type { PublishResult } from '@shearpath/platform';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { BATCH_SIZE, NUMBER_OUTBOX, OUTBOX_POLL_MS, OutboxPublisher } from '../src/events/outbox-publisher.ts';

/** Starts the publisher over scripted passes; past the script, every pass finds nothing. */
async function startPublisher(script: (PublishResult | Error)[], pollMs = 20) {
  const calls: number[] = [];
  const numberOnce = async () => {
    calls.push(Date.now());
    const next = script.shift() ?? { skipped: false, numbered: 0 };
    if (next instanceof Error) throw next;
    return next;
  };
  const module = await Test.createTestingModule({
    providers: [
      OutboxPublisher,
      { provide: NUMBER_OUTBOX, useValue: numberOnce },
      { provide: OUTBOX_POLL_MS, useValue: pollMs },
    ],
  }).compile();
  module.useLogger(false);
  await module.init();
  return { module, calls };
}

describe('the outbox publisher loop', () => {
  it('runs again at once after a full batch, then waits a poll interval', async () => {
    const full = { skipped: false, numbered: BATCH_SIZE } as const;
    const { module, calls } = await startPublisher([full, full, { skipped: false, numbered: 3 }], 200);
    await sleep(100);
    await module.close();
    // Two full batches and the partial one ran back to back; the next pass waits 200 ms.
    expect(calls).toHaveLength(3);
  });

  it('keeps going after a failed pass, and after a pass another process held the lock for', async () => {
    const { module, calls } = await startPublisher([new Error('connection lost'), { skipped: true }]);
    await sleep(150);
    await module.close();
    expect(calls.length).toBeGreaterThan(2);
  });

  it('stops on shutdown without waiting out the poll interval', async () => {
    const { module, calls } = await startPublisher([], 60_000);
    await sleep(20);
    const started = Date.now();
    await module.close();
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(calls).toHaveLength(1);
  });
});

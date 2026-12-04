import { describe, expect, it } from 'vitest';
import { accountDelayMs, addressDelayMs, attemptKey, type ThrottleLimits } from '../src/throttle.ts';

// The throttling windows (#181), as #176 sets them: 5 failures for an account in 15 minutes, then
// a delay that doubles up to 15 minutes; 30 failures from an address in 15 minutes.

const MINUTE = 60_000;
const limits: ThrottleLimits = {
  windowMs: 15 * MINUTE,
  accountFailures: 5,
  addressFailures: 30,
  baseDelayMs: MINUTE,
  maxDelayMs: 15 * MINUTE,
  retentionMs: 24 * 60 * MINUTE,
};

describe('an account', () => {
  it('may try freely below the limit', () => {
    for (const failures of [0, 1, 4]) expect(accountDelayMs(limits, failures, 0)).toBe(0);
  });

  it('is refused for the base delay at the limit, doubling with each further failure up to the longest', () => {
    expect([5, 6, 7, 8, 9, 10, 50].map((failures) => accountDelayMs(limits, failures, 0) / MINUTE)).toEqual([1, 2, 4, 8, 15, 15, 15]);
  });

  it('waits from its latest failure, and may try again once the delay has passed', () => {
    expect(accountDelayMs(limits, 6, 30_000)).toBe(2 * MINUTE - 30_000);
    expect(accountDelayMs(limits, 6, 2 * MINUTE)).toBe(0);
    // Never locked for good: the longest delay passes too, however many failures.
    expect(accountDelayMs(limits, 10_000, 15 * MINUTE)).toBe(0);
  });

  it('follows the configured values', () => {
    const strict = { ...limits, accountFailures: 3, baseDelayMs: 10_000, maxDelayMs: 25_000 };
    expect([2, 3, 4, 5].map((failures) => accountDelayMs(strict, failures, 0))).toEqual([0, 10_000, 20_000, 25_000]);
  });
});

describe('an address', () => {
  const ages = (count: number, newestMs = 0, stepMs = 1000) => Array.from({ length: count }, (_, i) => newestMs + i * stepMs);

  it('may try freely below the limit', () => {
    expect(addressDelayMs(limits, [])).toBe(0);
    expect(addressDelayMs(limits, ages(29))).toBe(0);
  });

  it('is refused at the limit until its oldest counted failure leaves the window', () => {
    // 30 failures, newest just now, oldest 29 s ago: one must age out, 15 min after it happened.
    expect(addressDelayMs(limits, ages(30))).toBe(15 * MINUTE - 29_000);
    expect(addressDelayMs(limits, ages(30, 15 * MINUTE - 29_000))).toBe(0);
  });

  it('uses only the newest failures at the limit, more of them having been made before', () => {
    expect(addressDelayMs(limits, ages(30, 0, 10_000))).toBe(15 * MINUTE - 290_000);
  });
});

describe('the attempt key', () => {
  it('is the username as an account stores it, whether or not one does', () => {
    expect(attemptKey('  Dana.Planner ')).toBe('dana.planner');
    expect(attemptKey('not a username!')).toBe('not a username!');
    expect(attemptKey('x'.repeat(500))).toHaveLength(200);
    expect(attemptKey(undefined)).toBe('');
    expect(attemptKey(42)).toBe('');
  });
});

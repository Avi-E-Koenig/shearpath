import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { event, eventSchemas } from '../src/index.ts';

describe('event contracts (D8)', () => {
  it('builds an event with its type, version and parsed payload, dropping unknown fields', () => {
    const lotId = randomUUID();
    const built = event('ReservationCancelled', 1, { reservationId: lotId, lotId, sheets: 2, extra: 'x' } as never);
    expect(built).toEqual({ type: 'ReservationCancelled', schemaVersion: 1, payload: { reservationId: lotId, lotId, sheets: 2 }, topics: ['stock'] });
  });

  it('refuses a malformed payload, so no command records one', () => {
    expect(() => event('StockReserved', 1, { reservationId: 'nope', lotId: randomUUID(), cuttingJobId: randomUUID(), sheets: 0 })).toThrow();
  });

  it('names every event type the way the outbox accepts it', () => {
    for (const type of Object.keys(eventSchemas)) expect(type).toMatch(/^[A-Z][A-Za-z]+$/);
  });
});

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

  it('requires the station in ProductionReported version 3, for a cut and a fold, and still reads versions 1 and 2', () => {
    const id = () => randomUUID();
    const partGroups = [{ partGroupId: id(), workOrderId: id(), orderItemId: id(), pieces: 8 }];
    const cut = { runId: id(), operation: 'cut' as const, cuttingJobId: id(), lotId: id(), sheetsConsumed: 2, partGroups, scrapStrips: 1 };
    const fold = { runId: id(), operation: 'fold' as const, cuttingJobId: id(), sourcePartGroupId: id(), partGroups };
    const { 1: v1, 2: v2, 3: v3 } = eventSchemas.ProductionReported;
    expect(v1.parse(cut)).toEqual(cut);
    for (const report of [cut, fold]) {
      expect(v2.parse(report)).toEqual(report);
      expect(v3.safeParse(report).success).toBe(false);
      const atStation = { ...report, stationId: id() };
      expect(v3.parse(atStation)).toEqual(atStation);
    }
  });

  it('names every event type the way the outbox accepts it', () => {
    for (const type of Object.keys(eventSchemas)) expect(type).toMatch(/^[A-Z][A-Za-z]+$/);
  });
});

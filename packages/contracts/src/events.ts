import { z } from 'zod';

// Event payloads, each with its own versioned schema, separate from the REST shapes (D8). A
// payload's version changes only when its shape does, and old versions keep parsing, so stored
// events and fixtures stay readable (Contract Evolution).

const Id = z.uuid();
const Sheets = z.number().int().positive();

/** Raw material entered the plant as a new lot at a warehouse location (Inventory). */
export const IntakeRecordedV1 = z.object({
  lotId: Id,
  locationId: Id,
  sheets: Sheets,
  material: z.string().min(1),
  thicknessMm: z.number().positive(),
  widthMm: z.number().int().positive(),
  lengthMm: z.number().int().positive(),
});

/** Sheets of a lot were claimed for a cutting job (Inventory, ADR 0004). */
export const StockReservedV1 = z.object({
  reservationId: Id,
  lotId: Id,
  cuttingJobId: Id,
  sheets: Sheets,
});

/** An active reservation ended without being issued; its sheets are free again (Inventory). */
export const ReservationCancelledV1 = z.object({
  reservationId: Id,
  lotId: Id,
  sheets: Sheets,
});

/** Every event type, by version. A new version is added here; old ones are never removed. */
export const eventSchemas = {
  IntakeRecorded: { 1: IntakeRecordedV1 },
  StockReserved: { 1: StockReservedV1 },
  ReservationCancelled: { 1: ReservationCancelledV1 },
} as const;

export type EventType = keyof typeof eventSchemas;

/** An event's type, its current schema version and payload, as a command records it. */
export interface EventOf<T extends EventType, V extends keyof (typeof eventSchemas)[T] & number> {
  readonly type: T;
  readonly schemaVersion: V;
  readonly payload: z.infer<(typeof eventSchemas)[T][V] & z.ZodType>;
}

/** Builds an event, parsing its payload against its schema, so no command records a malformed one. */
export function event<T extends EventType, V extends keyof (typeof eventSchemas)[T] & number>(
  type: T,
  schemaVersion: V,
  payload: z.input<(typeof eventSchemas)[T][V] & z.ZodType>,
): EventOf<T, V> {
  const schema = eventSchemas[type][schemaVersion] as z.ZodType;
  return { type, schemaVersion, payload: schema.parse(payload) as EventOf<T, V>['payload'] };
}

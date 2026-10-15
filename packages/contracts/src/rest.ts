import { z } from 'zod';

// REST shapes for /api/v1 (ADR 0012), separate from the event payloads (D8). OpenAPI component
// names come from the DTO classes in apps/api, so these schemas carry no names of their own.

const Id = z.uuid();

/** The visitor's session: which workspace their cookie pins. */
export const Session = z.object({ workspaceId: Id });

export const LocationType = z.enum([
  'warehouse',
  'station_input',
  'station_output',
  'in_transit',
  'remnant_storage',
  'scrap',
  'finished_goods',
]);

export const Location = z.object({ id: Id, code: z.string(), name: z.string(), type: LocationType });
export const LocationList = z.array(Location);

export const Balance = z.object({
  itemId: Id,
  locationId: Id,
  unit: z.enum(['sheets', 'pieces', 'strips']),
  quantity: z.number().int().nonnegative(),
});
export const BalanceList = z.array(Balance);

/** POST /inventory/lots: demo step 1, intake of raw sheets at a warehouse location. */
export const RecordIntakeRequest = z.object({
  locationId: Id,
  sheets: z.number().int().positive().max(100_000),
  material: z.string().min(1).max(100),
  thicknessMm: z.number().positive().max(1000),
  widthMm: z.number().int().positive().max(100_000),
  lengthMm: z.number().int().positive().max(100_000),
});

export const RecordIntakeResponse = z.object({ lotId: Id });

export const Lot = z.object({
  id: Id,
  /** The lot's item in the ledger, which its balances name. */
  stockItemId: Id,
  locationId: Id,
  material: z.string(),
  thicknessMm: z.number(),
  widthMm: z.number().int(),
  lengthMm: z.number().int(),
  onHand: z.number().int().nonnegative(),
  reserved: z.number().int().nonnegative(),
  free: z.number().int().nonnegative(),
});
export const LotList = z.array(Lot);

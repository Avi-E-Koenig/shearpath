import { z } from 'zod';

// REST schemas for the inventory context (ADR 0012). The API's DTO classes name
// them in OpenAPI; a root `.meta({ id })` breaks nestjs-zod 5.5's cleanup.

export const Sheet = z.object({
  id: z.uuid(),
  material: z.string(),
  quantity: z.number().int().nonnegative(),
});
export type Sheet = z.infer<typeof Sheet>;

export const ReserveSheet = z.object({
  sheetId: z.uuid(),
  quantity: z.number().int().positive(),
});
export type ReserveSheet = z.infer<typeof ReserveSheet>;

export const Reservation = ReserveSheet.extend({ id: z.uuid() });
export type Reservation = z.infer<typeof Reservation>;

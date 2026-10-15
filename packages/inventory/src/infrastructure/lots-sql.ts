import { sql, type WorkspaceTx } from '@shearpath/platform';
import { z } from 'zod';

// Inventory's SQL (ADR 0018): lots and reservations. Rows parsed with zod; workspace_id comes
// from the transaction's workspace.

const IdRow = z.object({ id: z.uuid() });

export const LotRow = z.object({
  id: z.uuid(),
  stockItemId: z.uuid(),
  locationId: z.uuid(),
  material: z.string(),
  thicknessMm: z.coerce.number(), // numeric arrives as text
  widthMm: z.number().int(),
  lengthMm: z.number().int(),
  onHand: z.number().int().nonnegative(),
  reserved: z.number().int().nonnegative(),
});
export type Lot = z.infer<typeof LotRow>;

export const ReservationRow = z.object({
  id: z.uuid(),
  lotId: z.uuid(),
  cuttingJobId: z.uuid(),
  quantity: z.number().int().positive(),
  state: z.enum(['active', 'issued', 'cancelled']),
});
export type Reservation = z.infer<typeof ReservationRow>;

export async function insertLot(
  tx: WorkspaceTx,
  lot: Omit<Lot, 'id' | 'reserved'>,
): Promise<string> {
  const rows = await tx.query(sql`
    insert into inventory.lot (stock_item_id, location_id, material, thickness_mm, width_mm, length_mm, on_hand)
    values (${lot.stockItemId}, ${lot.locationId}, ${lot.material}, ${lot.thicknessMm}, ${lot.widthMm}, ${lot.lengthMm}, ${lot.onHand})
    returning id
  `);
  return IdRow.parse(rows[0]).id;
}

export async function selectLot(tx: WorkspaceTx, id: string): Promise<Lot | undefined> {
  const rows = await tx.query(sql`
    select id, stock_item_id as "stockItemId", location_id as "locationId", material, thickness_mm as "thicknessMm",
           width_mm as "widthMm", length_mm as "lengthMm", on_hand as "onHand", reserved
    from inventory.lot where id = ${id}
  `);
  return rows[0] && LotRow.parse(rows[0]);
}

export async function selectLots(tx: WorkspaceTx): Promise<Lot[]> {
  const rows = await tx.query(sql`
    select id, stock_item_id as "stockItemId", location_id as "locationId", material, thickness_mm as "thicknessMm",
           width_mm as "widthMm", length_mm as "lengthMm", on_hand as "onHand", reserved
    from inventory.lot order by received_at, id
  `);
  return z.array(LotRow).parse(rows);
}

/** Moves a lot's stored reserved total; the CHECK keeps it within on_hand (ADR 0011). */
export async function addToReserved(tx: WorkspaceTx, lotId: string, delta: number): Promise<void> {
  await tx.query(sql`update inventory.lot set reserved = reserved + ${delta} where id = ${lotId}`);
}

export async function insertReservation(
  tx: WorkspaceTx,
  reservation: { lotId: string; cuttingJobId: string; quantity: number },
): Promise<string> {
  const rows = await tx.query(sql`
    insert into inventory.reservation (lot_id, cutting_job_id, quantity)
    values (${reservation.lotId}, ${reservation.cuttingJobId}, ${reservation.quantity})
    returning id
  `);
  return IdRow.parse(rows[0]).id;
}

export async function selectReservation(tx: WorkspaceTx, id: string): Promise<Reservation | undefined> {
  const rows = await tx.query(sql`
    select id, lot_id as "lotId", cutting_job_id as "cuttingJobId", quantity, state
    from inventory.reservation where id = ${id}
  `);
  return rows[0] && ReservationRow.parse(rows[0]);
}

/** Ends an active reservation as issued or cancelled. False if it was no longer active. */
export async function endReservation(tx: WorkspaceTx, id: string, state: 'issued' | 'cancelled'): Promise<boolean> {
  const rows = await tx.query(sql`
    update inventory.reservation set state = ${state}, ended_at = now()
    where id = ${id} and state = 'active'
    returning id
  `);
  return rows.length === 1;
}

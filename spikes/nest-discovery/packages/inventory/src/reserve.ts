import { z } from 'zod';
import { recordEvent, type WorkspaceTx } from '@spike/platform';

export const ReserveSheet = z.object({
  sheetId: z.uuid(),
  quantity: z.number().int().positive(),
});
export type ReserveSheet = z.infer<typeof ReserveSheet>;

export const Reservation = z.object({
  id: z.uuid(),
  sheetId: z.uuid(),
  quantity: z.number().int().positive(),
});
export type Reservation = z.infer<typeof Reservation>;

export class SheetNotFound extends Error {
  constructor(readonly sheetId: string) {
    super(`Sheet ${sheetId} not found`);
  }
}

export class InsufficientFreeStock extends Error {
  constructor(readonly sheetId: string, readonly requested: number, readonly free: number) {
    super(`Sheet ${sheetId} has ${free} free, ${requested} requested`);
  }
}

const Free = z.object({ free: z.coerce.number().int() });

/**
 * Reserves quantity from a sheet. It never retries or commits: the caller's unit
 * of work does both, and this function may run again on a fresh transaction.
 */
export async function reserve(tx: WorkspaceTx, command: ReserveSheet): Promise<Reservation> {
  const rows = await tx`
    select s.quantity - coalesce(sum(r.quantity), 0) as free
    from inventory.sheet s
    left join inventory.reservation r on r.workspace_id = s.workspace_id and r.sheet_id = s.id
    where s.id = ${command.sheetId}
    group by s.workspace_id, s.id
  `;
  if (rows.length === 0) throw new SheetNotFound(command.sheetId);
  const { free } = Free.parse(rows[0]);
  if (free < command.quantity) throw new InsufficientFreeStock(command.sheetId, command.quantity, free);

  const [row] = await tx`
    insert into inventory.reservation (sheet_id, quantity)
    values (${command.sheetId}, ${command.quantity})
    returning id, sheet_id as "sheetId", quantity
  `;
  const reservation = Reservation.parse(row);
  await recordEvent(tx, 'ReservationMade', reservation);
  return reservation;
}

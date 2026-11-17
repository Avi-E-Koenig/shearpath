import { event } from '@shearpath/contracts';
import { DomainRefusal, recordEvent, type WorkspaceTx } from '@shearpath/platform';
import { createStockItem, dispatch, findLocation, findTransfer, post } from '@shearpath/stock-ledger';
import { reservationRefusal } from '../domain/free-quantity.ts';
import {
  addToOnHand,
  addToReserved,
  endReservation,
  insertLot,
  insertReservation,
  selectLot,
  selectReservation,
} from '../infrastructure/lots-sql.ts';

// Inventory's commands. Each runs inside the caller's unit of work (ADR 0011): SERIALIZABLE, so
// two commands that read the same lot can't both act on a number the other one changed. Each
// writes Inventory's tables, the ledger through its published operations, and its event, all
// in that one transaction.

export interface RecordIntake {
  readonly locationId: string;
  readonly sheets: number;
  readonly material: string;
  readonly thicknessMm: number;
  readonly widthMm: number;
  readonly lengthMm: number;
}

/** Intake: raw sheets enter the plant as a new lot at a warehouse location (Intake). */
export async function recordIntake(tx: WorkspaceTx, command: RecordIntake): Promise<{ lotId: string }> {
  const location = await findLocation(tx, command.locationId);
  if (!location) throw new DomainRefusal({ status: 404, code: 'location-not-found', detail: 'no such location' });
  if (location.type !== 'warehouse') {
    throw new DomainRefusal({
      status: 422,
      code: 'not-a-warehouse',
      detail: `intake goes to a warehouse location, not ${location.code} (${location.type})`,
    });
  }

  const stockItemId = await createStockItem(tx, 'sheets', 'inventory');
  await post(tx, 'opening', [{ itemId: stockItemId, locationId: location.id, quantity: command.sheets }]);
  const lotId = await insertLot(tx, {
    stockItemId,
    locationId: location.id,
    material: command.material,
    thicknessMm: command.thicknessMm,
    widthMm: command.widthMm,
    lengthMm: command.lengthMm,
    onHand: command.sheets,
  });
  await recordEvent(tx, event('IntakeRecorded', 1, { lotId, ...command }));
  return { lotId };
}

export interface Reserve {
  readonly lotId: string;
  readonly sheets: number;
  readonly cuttingJobId: string;
}

/**
 * Claims sheets of one lot for a cutting job, without moving them (ADR 0004). Refused when the
 * lot hasn't that many free. The lot's stored reserved total moves in the same transaction,
 * under its CHECK, the backstop if the free-quantity check were ever wrong (ADR 0011).
 */
export async function reserve(tx: WorkspaceTx, command: Reserve): Promise<{ reservationId: string }> {
  const lot = await selectLot(tx, command.lotId);
  if (!lot) throw new DomainRefusal({ status: 404, code: 'lot-not-found', detail: 'no such lot' });
  const refusal = reservationRefusal(lot, command.sheets);
  if (refusal) throw new DomainRefusal(refusal);

  await addToReserved(tx, lot.id, command.sheets);
  const reservationId = await insertReservation(tx, {
    lotId: lot.id,
    cuttingJobId: command.cuttingJobId,
    quantity: command.sheets,
  });
  await recordEvent(
    tx,
    event('StockReserved', 1, { reservationId, lotId: lot.id, cuttingJobId: command.cuttingJobId, sheets: command.sheets }),
  );
  return { reservationId };
}

/** Cancellation: ends an active reservation, so its sheets are free again. It stays on record. */
export async function cancelReservation(tx: WorkspaceTx, command: { reservationId: string }): Promise<void> {
  const reservation = await selectReservation(tx, command.reservationId);
  if (!reservation) throw new DomainRefusal({ status: 404, code: 'reservation-not-found', detail: 'no such reservation' });
  if (!(await endReservation(tx, reservation.id, { state: 'cancelled' }))) {
    throw new DomainRefusal({
      status: 409,
      code: 'reservation-not-active',
      detail: `the reservation is already ${reservation.state}`,
    });
  }
  await addToReserved(tx, reservation.lotId, -reservation.quantity);
  await recordEvent(
    tx,
    event('ReservationCancelled', 1, {
      reservationId: reservation.id,
      lotId: reservation.lotId,
      sheets: reservation.quantity,
    }),
  );
}

export interface IssueAgainstReservation {
  readonly reservationId: string;
  readonly transferId: string;
}

/**
 * Issue (architecture.md §4): the reservation's sheets leave the warehouse on a requested transfer.
 * In one unit of work it checks the reservation and that the transfer carries exactly its sheets
 * from its lot's location, marks it issued, takes the sheets off the lot, and dispatches the
 * transfer through the ledger. A reservation is issued whole or not at all.
 */
export async function issueAgainstReservation(tx: WorkspaceTx, command: IssueAgainstReservation): Promise<void> {
  const reservation = await selectReservation(tx, command.reservationId);
  if (!reservation) throw new DomainRefusal({ status: 404, code: 'reservation-not-found', detail: 'no such reservation' });
  if (reservation.state !== 'active') {
    throw new DomainRefusal({ status: 409, code: 'reservation-not-active', detail: `the reservation is already ${reservation.state}` });
  }
  const transfer = await findTransfer(tx, command.transferId);
  if (!transfer) throw new DomainRefusal({ status: 404, code: 'transfer-not-found', detail: 'no such transfer' });
  const lot = (await selectLot(tx, reservation.lotId))!;
  const mismatch = [
    transfer.itemId !== lot.stockItemId && 'it carries another item',
    transfer.fromLocationId !== lot.locationId && "it doesn't leave from the lot's location",
    transfer.quantity !== reservation.quantity && `it carries ${transfer.quantity}, not the ${reservation.quantity} reserved`,
  ].filter(Boolean);
  if (mismatch.length > 0) {
    throw new DomainRefusal({
      status: 422,
      code: 'transfer-does-not-match-reservation',
      detail: `the transfer can't issue this reservation: ${mismatch.join('; ')}`,
    });
  }

  if (!(await endReservation(tx, reservation.id, { state: 'issued', transferId: transfer.id }))) {
    throw new DomainRefusal({ status: 409, code: 'reservation-not-active', detail: 'the reservation ended meanwhile' });
  }
  await addToReserved(tx, lot.id, -reservation.quantity);
  await addToOnHand(tx, lot.id, -reservation.quantity);
  await dispatch(tx, { transferId: transfer.id }, { viaInventory: true });
  await recordEvent(
    tx,
    event('StockIssued', 1, {
      reservationId: reservation.id,
      lotId: lot.id,
      transferId: transfer.id,
      sheets: reservation.quantity,
    }),
  );
}

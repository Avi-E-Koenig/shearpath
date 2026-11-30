// The Inventory context: lots, receipt, reservations, issue and free quantity.
// Its published API: other packages import only what this file exports (ADR 0016).
export {
  cancelReservation,
  issueAgainstReservation,
  type IssueAgainstReservation,
  recordIntake,
  type RecordIntake,
  reserve,
  type Reserve,
} from './application/commands.ts';
export { getLot, getReservation, listLots } from './application/queries.ts';
export { freeSheets, type LotStock, reservationRefusal } from './domain/free-quantity.ts';
export { type Lot, type Reservation } from './infrastructure/lots-sql.ts';

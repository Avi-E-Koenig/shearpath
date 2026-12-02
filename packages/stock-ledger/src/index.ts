// The shared kernel: locations, ledger lines, transfers and balances.
// Its published API: other packages import only what this file exports (ADR 0016).
export {
  balances,
  createLocation,
  createStockItem,
  drift,
  findLocation,
  heldAt,
  listLocations,
  NegativeBalance,
  post,
} from './application/ledger.ts';
export {
  dispatch,
  findTransfer,
  listTransfers,
  receive,
  requestTransfer,
  type RequestTransfer,
} from './application/transfers.ts';
export { inTransit, TRANSFER_STATES, type TransferState } from './domain/transfer.ts';
export {
  InvalidPosting,
  type LineInput,
  LOCATION_TYPES,
  type LocationType,
  type Owner,
  OWNERS,
  TXN_KINDS,
  type TxnKind,
  type Unit,
  UNITS,
} from './domain/posting.ts';
export { type Balance, type Location, type StockItem } from './infrastructure/ledger-sql.ts';
export { type Transfer } from './infrastructure/transfers-sql.ts';

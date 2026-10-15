// The shared kernel: locations, ledger lines, transfers and balances.
// Its published API: other packages import only what this file exports (ADR 0016).
export {
  balances,
  createLocation,
  createStockItem,
  drift,
  findLocation,
  listLocations,
  NegativeBalance,
  post,
} from './application/ledger.ts';
export {
  InvalidPosting,
  type LineInput,
  LOCATION_TYPES,
  type LocationType,
  TXN_KINDS,
  type TxnKind,
  type Unit,
  UNITS,
} from './domain/posting.ts';
export { type Balance, type Location } from './infrastructure/ledger-sql.ts';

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

export const TransferState = z.enum(['requested', 'in_transit', 'partially_arrived', 'arrived']);

/** POST /ledger/transfers: a requested move; nothing moves until it's dispatched. */
export const RequestTransferRequest = z.object({
  itemId: Id,
  fromLocationId: Id,
  toLocationId: Id,
  quantity: z.number().int().positive().max(1_000_000),
});
export const RequestTransferResponse = z.object({ transferId: Id });

export const Transfer = z.object({
  id: Id,
  itemId: Id,
  fromLocationId: Id,
  transitLocationId: Id,
  toLocationId: Id,
  quantity: z.number().int().positive(),
  state: TransferState,
  receivedQuantity: z.number().int().nonnegative(),
});
export const TransferList = z.array(Transfer);

/** POST /ledger/transfers/{id}/receive: the part of the transfer confirmed at its destination. */
export const ReceiveTransferRequest = z.object({ quantity: z.number().int().positive().max(1_000_000) });
export const ReceiveTransferResponse = z.object({ state: TransferState, receivedQuantity: z.number().int().positive() });

/** POST /inventory/reservations/{id}/issue: demo step 4, the reservation's sheets leave on a transfer. */
export const IssueReservationRequest = z.object({ transferId: Id });
export const IssueReservationResponse = z.object({ reservationId: Id, transferId: Id });

/**
 * POST /ordering/imports: demo step 2, one delivery of orders from the upstream system. Each record
 * is validated on its own, so the request only fixes the envelope; a record that fails comes back
 * with field errors in the response instead of failing the request (Order Import).
 */
export const ImportOrdersRequest = z.object({
  sourceSystem: z.string().trim().min(1).max(64),
  orders: z
    .array(z.unknown())
    .min(1)
    .max(500)
    .describe(
      'Order records: { sourceOrderId, sourceRevision, customer, items: [{ sourceLineId, material, thickness, width, length, unit: "mm", quantity, rotationAllowed }] }',
    ),
});

export const FieldError = z.object({ path: z.string(), code: z.string(), message: z.string() });

export const ImportOutcome = z.enum(['imported', 'duplicate', 'rejected']);

/** What one record of an import came to; an imported one may list lines rejected on their own. */
export const ImportRecordResult = z.object({
  position: z.number().int().nonnegative(),
  sourceOrderId: z.string().optional(),
  sourceRevision: z.string().optional(),
  outcome: ImportOutcome,
  orderId: Id.optional(),
  errors: z.array(FieldError),
});

export const ImportOrdersResponse = z.object({ importId: Id, records: z.array(ImportRecordResult) });

/** GET /ordering/imports/{id}: an import's status, with each record's outcome and errors. */
export const OrderImport = z.object({
  id: Id,
  sourceSystem: z.string(),
  transport: z.enum(['api']),
  receivedAt: z.iso.datetime({ offset: true }),
  importedCount: z.number().int().nonnegative(),
  duplicateCount: z.number().int().nonnegative(),
  rejectedCount: z.number().int().nonnegative(),
  /** Each record's outcome, with the payload as received, kept for audit. */
  records: z.array(ImportRecordResult.extend({ payload: z.unknown() })),
});

export const OrderStatus = z.enum(['pending_approval', 'accepted', 'rejected']);

export const OrderItem = z.object({
  orderItemId: Id,
  revision: z.number().int().positive(),
  sourceLineId: z.string(),
  material: z.string(),
  thicknessMm: z.number().positive(),
  widthMm: z.number().positive(),
  lengthMm: z.number().positive(),
  quantity: z.number().int().positive(),
  rotationAllowed: z.boolean(),
});

export const Order = z.object({
  id: Id,
  importId: Id,
  sourceSystem: z.string(),
  sourceOrderId: z.string(),
  sourceRevision: z.string(),
  customer: z.string(),
  status: OrderStatus,
  decidedAt: z.iso.datetime({ offset: true }).optional(),
  decisionNote: z.string().optional(),
  items: z.array(OrderItem),
});
export const OrderList = z.array(Order);

/** POST /ordering/orders/{id}/approve and /reject: the order approver's decision, with an optional note. */
export const DecideOrderRequest = z.object({ note: z.string().trim().min(1).max(500).optional() });
export const DecideOrderResponse = z.object({ orderId: Id, status: OrderStatus });

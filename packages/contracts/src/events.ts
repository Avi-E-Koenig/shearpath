import { z } from 'zod';
import { liveTopics, type LiveTopic } from './live.ts';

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

/** A transfer left its source: its whole quantity is now in transit (Stock Ledger, ADR 0003). */
export const TransferDispatchedV1 = z.object({
  transferId: Id,
  itemId: Id,
  fromLocationId: Id,
  toLocationId: Id,
  quantity: z.number().int().positive(),
});

/** Part or all of a transfer arrived and was confirmed at its destination (Stock Ledger). */
export const TransferReceivedV1 = z.object({
  transferId: Id,
  quantity: z.number().int().positive(),
  receivedQuantity: z.number().int().positive(),
  arrived: z.boolean(),
});

/** A reservation's sheets left the warehouse on a transfer; the reservation is issued (Inventory). */
export const StockIssuedV1 = z.object({
  reservationId: Id,
  lotId: Id,
  transferId: Id,
  sheets: Sheets,
});

/** An order from upstream passed validation and awaits the order approver (Ordering, Order Import). */
export const OrderImportedV1 = z.object({
  orderId: Id,
  importId: Id,
  sourceSystem: z.string().min(1),
  sourceOrderId: z.string().min(1),
  sourceRevision: z.string().min(1),
  items: z.array(z.object({ orderItemId: Id, revision: z.number().int().positive(), quantity: z.number().int().positive() })).min(1),
});

/** The order approver accepted an order: its items are now plannable demand (Ordering, Order Approval). */
export const OrderApprovedV1 = z.object({ orderId: Id, note: z.string().min(1).optional() });

/** The order approver rejected an order: none of its items will be planned (Ordering, Order Approval). */
export const OrderRejectedV1 = z.object({ orderId: Id, note: z.string().min(1).optional() });

/**
 * A changed upstream order passed validation as a new revision of the order it maps to, and awaits
 * the order approver; nothing it proposes is plannable yet (Ordering, Order Import).
 */
export const OrderRevisionImportedV1 = z.object({
  orderId: Id,
  importId: Id,
  revision: z.number().int().min(2),
  sourceSystem: z.string().min(1),
  sourceOrderId: z.string().min(1),
  sourceRevision: z.string().min(1),
  items: z
    .array(z.object({ orderItemId: Id, quantity: z.number().int().positive(), previousQuantity: z.number().int().positive() }))
    .min(1),
});

/** The order approver accepted a revision: its items are now the order's demand (Ordering, Order Approval). */
export const OrderRevisionApprovedV1 = z.object({
  orderId: Id,
  revision: z.number().int().min(2),
  inProduction: z.boolean(),
  items: z
    .array(z.object({ orderItemId: Id, quantity: z.number().int().positive(), previousQuantity: z.number().int().positive() }))
    .min(1),
  note: z.string().min(1).optional(),
});

/** The order approver rejected a revision: the order stays at its current revision (Ordering, Order Approval). */
export const OrderRevisionRejectedV1 = z.object({ orderId: Id, revision: z.number().int().min(2), note: z.string().min(1).optional() });

const Role = z.enum(['planner', 'warehouse', 'operator', 'supervisor']);
const TaskKind = z.enum(['order-revision-exception', 'revision-acknowledgment', 'surplus-decision']);
const TaskSubject = z.object({ type: z.enum(['order', 'work_order', 'part_group']), id: Id });

/** A task now waits for a role, at one station or all of them (Coordination, Task). */
export const TaskCreatedV1 = z.object({
  taskId: Id,
  role: Role,
  stationId: Id.optional(),
  kind: TaskKind,
  subject: TaskSubject,
});

/** One person of the role claimed the task before acting (Coordination, Task Claims and Handoff). */
export const TaskClaimedV1 = z.object({ taskId: Id, kind: TaskKind, claimedBy: z.object({ role: Role, name: z.string().min(1) }) });

/**
 * Who acted (#183): the role, the person's name, and the account's id when signed in. A demo
 * visitor has no user id, and its name is the role's fictional person.
 */
const ActorV2 = z.object({ role: Role, name: z.string().min(1), userId: Id.optional() });

/** V2 records the claimant's account when signed in (#183). */
export const TaskClaimedV2 = z.object({ taskId: Id, kind: TaskKind, claimedBy: ActorV2 });

/** The claimant resolved the task by doing it (Coordination, Task). */
export const TaskResolvedV1 = z.object({ taskId: Id, kind: TaskKind, resolution: z.string().min(1) });

/** An alert informed a role, at one station or all of them; nothing to claim (Coordination). */
export const AlertRaisedV1 = z.object({
  notificationId: Id,
  role: z.enum(['planner', 'warehouse', 'operator', 'supervisor']),
  stationId: Id.optional(),
  kind: z.enum(['order-revision-pending']),
  subject: z.object({ type: z.literal('order'), id: Id }),
});

export const Operation = z.enum(['cut', 'fold']);

/** The planner set up a cutting job: its work orders, the lot it draws on and its profile (Planning). */
export const CuttingJobCreatedV1 = z.object({
  cuttingJobId: Id,
  cuttingProfileRevisionId: Id,
  lotId: Id,
  workOrders: z
    .array(z.object({ workOrderId: Id, orderItemId: Id, quantity: z.number().int().positive(), route: z.array(Operation).min(1) }))
    .min(1),
});

/**
 * The planner released a new revision of a work order, to the quantity its order item now asks for
 * (Work Order Revision). Work in progress beyond it was split off as surplus where it lay: one
 * group divided into one that continues (if any) and one held for the planner's decision.
 */
export const WorkOrderRevisionReleasedV1 = z.object({
  workOrderId: Id,
  revision: z.number().int().min(2),
  cuttingJobId: Id,
  orderItemId: Id,
  orderItemRevision: z.number().int().positive(),
  quantity: z.number().int().positive(),
  previousQuantity: z.number().int().positive(),
  split: z.object({
    sourcePartGroupId: Id,
    locationId: Id,
    continuing: z.object({ partGroupId: Id, pieces: z.number().int().positive() }).optional(),
    surplus: z.object({ partGroupId: Id, pieces: z.number().int().positive() }),
  }),
});

/**
 * The planner decided what happens to a surplus part group (Output Variance): kept as general
 * stock, it leaves its order's demand where it lies, keeping its lineage and the order it was made for.
 */
export const SurplusDecidedV1 = z.object({
  partGroupId: Id,
  disposition: z.enum(['general_stock']),
  orderItemId: Id,
  workOrderId: Id,
  pieces: z.number().int().positive(),
  taskId: Id,
});

/** V2 records who decided: the planner's name and, when signed in, account (#183). */
export const SurplusDecidedV2 = SurplusDecidedV1.extend({ decidedBy: ActorV2.extend({ role: z.literal('planner') }) });

/** A validated layout became a candidate for a cutting job (Planning, ADR 0005, ADR 0009). */
export const LayoutCandidateReadyV1 = z.object({
  cuttingJobId: Id,
  candidateId: Id,
  source: z.enum(['precomputed', 'solver']),
  sheets: Sheets,
});

/** The planner asked for a live solve of a cutting job; a solver worker will claim it (Planning, ADR 0010). */
export const SolveRequestedV1 = z.object({ cuttingJobId: Id, solveJobId: Id });

/** A live solve ended with no valid layout, or kept failing until its attempts ran out (Planning, ADR 0010). */
export const SolveFailedV1 = z.object({ cuttingJobId: Id, solveJobId: Id, failure: z.string().min(1) });

/** The planner released a layout for a cutting job; its sheets are to be reserved next (Planning). */
export const LayoutReleasedV1 = z.object({ cuttingJobId: Id, candidateId: Id, sheets: Sheets });

/** An operator reported a run: what it consumed and the part groups and scrap it made (Production). */
const ReportedPartGroups = z
  .array(z.object({ partGroupId: Id, workOrderId: Id, orderItemId: Id, pieces: z.number().int().positive() }))
  .min(1);
const CutReported = z.object({
  runId: Id,
  operation: z.literal('cut'),
  cuttingJobId: Id,
  lotId: Id,
  sheetsConsumed: Sheets,
  partGroups: ReportedPartGroups,
  scrapStrips: z.number().int().nonnegative(),
});
const FoldReported = z.object({
  runId: Id,
  operation: z.literal('fold'),
  cuttingJobId: Id,
  sourcePartGroupId: Id,
  partGroups: ReportedPartGroups,
});
export const ProductionReportedV1 = CutReported;

/** V2 adds the fold: it takes one cut part group and makes a folded one from it. A cut is as in V1. */
export const ProductionReportedV2 = z.discriminatedUnion('operation', [CutReported, FoldReported]);

/** V3 adds the station the run happened at, to the cut and the fold. */
export const ProductionReportedV3 = z.discriminatedUnion('operation', [
  CutReported.extend({ stationId: Id }),
  FoldReported.extend({ stationId: Id }),
]);

/**
 * A demo reset replaced this workspace with `replacedBy` and retired it (ADR 0015). Recorded in the
 * retired workspace, so its connected browsers learn it there and rejoin the new one.
 */
export const WorkspaceRetiredV1 = z.object({ replacedBy: Id });

// Members, as the workspace's administrator manages them (#184). Recorded in the workspace, with the
// administrator as actor. Never a password or its hash.

/** The administrator who made a change: their account's id and display name. */
const AdministratorV1 = z.object({ role: z.literal('administrator'), name: z.string().min(1), userId: Id });
const MemberRoles = z.array(z.enum(['planner', 'warehouse', 'operator', 'supervisor', 'administrator'])).min(1);

/** An account became a member: a new one with a temporary password, or an existing one by username. */
export const MemberAddedV1 = z.object({
  accountId: Id,
  username: z.string().min(1),
  displayName: z.string().min(1),
  roles: MemberRoles,
  newAccount: z.boolean(),
  by: AdministratorV1,
});

/** A member's roles in the workspace changed. */
export const MemberRolesChangedV1 = z.object({ accountId: Id, roles: MemberRoles, previousRoles: MemberRoles, by: AdministratorV1 });

/** A member was removed from the workspace; the account itself remains. */
export const MemberRemovedV1 = z.object({ accountId: Id, by: AdministratorV1 });

/** A member's password was reset to a temporary one, which they must change at their next sign-in. */
export const MemberPasswordResetV1 = z.object({ accountId: Id, by: AdministratorV1 });

/** A host command disabled the account everywhere: recorded in each workspace it was a member of. */
export const AccountDisabledV1 = z.object({ accountId: Id });

/** A host command deleted the account: recorded in each workspace it was a member of. */
export const AccountDeletedV1 = z.object({ accountId: Id });

/** Every event type, by version. A new version is added here; old ones are never removed. */
export const eventSchemas = {
  IntakeRecorded: { 1: IntakeRecordedV1 },
  StockReserved: { 1: StockReservedV1 },
  ReservationCancelled: { 1: ReservationCancelledV1 },
  TransferDispatched: { 1: TransferDispatchedV1 },
  TransferReceived: { 1: TransferReceivedV1 },
  StockIssued: { 1: StockIssuedV1 },
  OrderImported: { 1: OrderImportedV1 },
  OrderApproved: { 1: OrderApprovedV1 },
  OrderRejected: { 1: OrderRejectedV1 },
  OrderRevisionImported: { 1: OrderRevisionImportedV1 },
  AlertRaised: { 1: AlertRaisedV1 },
  OrderRevisionApproved: { 1: OrderRevisionApprovedV1 },
  OrderRevisionRejected: { 1: OrderRevisionRejectedV1 },
  TaskCreated: { 1: TaskCreatedV1 },
  TaskClaimed: { 1: TaskClaimedV1, 2: TaskClaimedV2 },
  TaskResolved: { 1: TaskResolvedV1 },
  CuttingJobCreated: { 1: CuttingJobCreatedV1 },
  LayoutCandidateReady: { 1: LayoutCandidateReadyV1 },
  LayoutReleased: { 1: LayoutReleasedV1 },
  WorkOrderRevisionReleased: { 1: WorkOrderRevisionReleasedV1 },
  SurplusDecided: { 1: SurplusDecidedV1, 2: SurplusDecidedV2 },
  SolveRequested: { 1: SolveRequestedV1 },
  SolveFailed: { 1: SolveFailedV1 },
  ProductionReported: { 1: ProductionReportedV1, 2: ProductionReportedV2, 3: ProductionReportedV3 },
  WorkspaceRetired: { 1: WorkspaceRetiredV1 },
  MemberAdded: { 1: MemberAddedV1 },
  MemberRolesChanged: { 1: MemberRolesChangedV1 },
  MemberRemoved: { 1: MemberRemovedV1 },
  MemberPasswordReset: { 1: MemberPasswordResetV1 },
  AccountDisabled: { 1: AccountDisabledV1 },
  AccountDeleted: { 1: AccountDeletedV1 },
} as const;

export type EventType = keyof typeof eventSchemas;

/** An event's type, its current schema version and payload, as a command records it. */
export interface EventOf<T extends EventType, V extends keyof (typeof eventSchemas)[T] & number> {
  readonly type: T;
  readonly schemaVersion: V;
  readonly payload: z.infer<(typeof eventSchemas)[T][V] & z.ZodType>;
  /** The live topics it goes to (ADR 0013). */
  readonly topics: readonly LiveTopic[];
}

/** Builds an event, parsing its payload against its schema, so no command records a malformed one. */
export function event<T extends EventType, V extends keyof (typeof eventSchemas)[T] & number>(
  type: T,
  schemaVersion: V,
  payload: z.input<(typeof eventSchemas)[T][V] & z.ZodType>,
): EventOf<T, V> {
  const schema = eventSchemas[type][schemaVersion] as z.ZodType;
  const parsed = schema.parse(payload) as EventOf<T, V>['payload'];
  return { type, schemaVersion, payload: parsed, topics: liveTopics(type, parsed as Record<string, unknown>) };
}

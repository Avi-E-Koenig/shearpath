import { z } from 'zod';

// REST shapes for /api/v1 (ADR 0012), separate from the event payloads (D8). OpenAPI component
// names come from the DTO classes in apps/api, so these schemas carry no names of their own.

const Id = z.uuid();

/**
 * The role a request acts in (ADR 0022), named on every request in the Acting-Role header. The
 * four business roles, and the administrator, who manages accounts (from #184).
 */
export const Role = z.enum(['planner', 'warehouse', 'operator', 'supervisor', 'administrator']);
export type Role = z.infer<typeof Role>;
export const BUSINESS_ROLES = ['planner', 'warehouse', 'operator', 'supervisor'] as const satisfies readonly Role[];
export const ACTING_ROLE_HEADER = 'Acting-Role';

/**
 * The visitor's session (ADR 0022): the workspace its cookie pins, and who holds it. A demo
 * session has no account and holds the four business roles; a signed-in one holds its account's
 * roles in the workspace. A signed-in session has no workspace until its account, a member of
 * several, picks one from `workspaces`; with `mustChangePassword`, it may only change the password.
 */
export const Session = z.object({
  workspaceId: Id.nullable(),
  account: z.object({ username: z.string(), displayName: z.string() }).nullable(),
  roles: z.array(Role),
  sharedDevice: z.boolean(),
  mustChangePassword: z.boolean(),
  /** The workspaces the account may pick or switch to (still serving requests); none for a demo session. */
  workspaces: z.array(z.object({ id: Id, name: z.string() })),
});
export type Session = z.infer<typeof Session>;

/** POST /session/sign-in. A device is shared unless the person says it isn't (ADR 0022). */
export const SignInRequest = z.object({
  username: z.string().max(200),
  password: z.string().max(1024),
  sharedDevice: z.boolean().default(true),
});
export type SignInRequest = z.infer<typeof SignInRequest>;

/** POST /session/password: the current password (a temporary one included) and the new one. */
export const ChangePasswordRequest = z.object({ currentPassword: z.string().max(1024), newPassword: z.string().max(1024) });
export type ChangePasswordRequest = z.infer<typeof ChangePasswordRequest>;

/** POST /session/workspace: pick, or switch to, one of the account's workspaces. */
export const SwitchWorkspaceRequest = z.object({ workspaceId: Id });
export type SwitchWorkspaceRequest = z.infer<typeof SwitchWorkspaceRequest>;

// The administrator's view of the workspace's members (#184).

/** One or more roles, each once. */
const MemberRoles = z.array(Role).min(1).max(5);

/** A member of the administrator's workspace: the account, and its roles there. */
export const Member = z.object({
  accountId: Id,
  username: z.string(),
  displayName: z.string(),
  roles: z.array(Role),
  /** Their password is temporary: they must change it at their next sign-in. */
  mustChangePassword: z.boolean(),
  /** A host command disabled the account everywhere: it can't sign in. */
  disabled: z.boolean(),
  addedAt: z.string(),
});
export type Member = z.infer<typeof Member>;

export const MemberList = z.object({ members: z.array(Member) });
export type MemberList = z.infer<typeof MemberList>;

/** POST /admin/members: a new account, with a temporary password the server chooses. */
export const CreateMemberRequest = z.object({ username: z.string().max(200), displayName: z.string().max(100), roles: MemberRoles });
export type CreateMemberRequest = z.infer<typeof CreateMemberRequest>;

/** POST /admin/members/existing: an account that already exists, by username. */
export const AddMemberRequest = z.object({ username: z.string().max(200), roles: MemberRoles });
export type AddMemberRequest = z.infer<typeof AddMemberRequest>;

/** PUT /admin/members/{accountId}/roles: the member's roles in the workspace, all of them. */
export const ChangeRolesRequest = z.object({ roles: MemberRoles });
export type ChangeRolesRequest = z.infer<typeof ChangeRolesRequest>;

/**
 * A temporary password, shown this once: the server keeps only its hash. The person must change it
 * at their next sign-in.
 */
const TemporaryPassword = z.string();

export const CreatedMember = z.object({ member: Member, temporaryPassword: TemporaryPassword });
export type CreatedMember = z.infer<typeof CreatedMember>;

export const PasswordReset = z.object({ temporaryPassword: TemporaryPassword });
export type PasswordReset = z.infer<typeof PasswordReset>;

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

/** GET /inventory/reservations/{id}: a reservation's state, and the transfer that took its sheets once issued. */
export const Reservation = z.object({
  id: Id,
  lotId: Id,
  cuttingJobId: Id,
  quantity: z.number().int().positive(),
  state: z.enum(['active', 'issued', 'cancelled']),
  transferId: Id.optional(),
});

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
  /** Set when the record was imported as a new revision of an order already imported. */
  revision: z.number().int().min(2).optional(),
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
  /** A revision from upstream awaiting the order approver; its items aren't plannable yet. */
  pendingRevision: z
    .object({
      revision: z.number().int().min(2),
      sourceRevision: z.string(),
      importId: Id,
      receivedAt: z.iso.datetime({ offset: true }),
      items: z.array(OrderItem.omit({ revision: true }).extend({ previousQuantity: z.number().int().positive() })),
    })
    .optional(),
});
export const OrderList = z.array(Order);

/** POST /ordering/orders/{id}/approve and /reject: the order approver's decision, with an optional note. */
export const DecideOrderRequest = z.object({ note: z.string().trim().min(1).max(500).optional() });
export const DecideOrderResponse = z.object({ orderId: Id, status: OrderStatus });

export const CuttingProfile = z.object({
  id: Id,
  cuttingProfileId: Id,
  revision: z.number().int().positive(),
  name: z.string(),
  kerfMm: z.number().nonnegative(),
  edgeTrimMm: z.number().nonnegative(),
  stages: z.number().int().positive(),
  firstCut: z.enum(['any', 'vertical', 'horizontal']),
});
export const CuttingProfileList = z.array(CuttingProfile);

export const RouteName = z.enum(['cut', 'cut-fold']);

/**
 * POST /planning/cutting-jobs: demo step 3, a cutting job for accepted order items, each planned
 * whole through its route, cut from one pinned lot under one cutting profile revision.
 */
export const CreateCuttingJobRequest = z.object({
  cuttingProfileRevisionId: Id,
  lotId: Id,
  items: z.array(z.object({ orderItemId: Id, route: RouteName })).min(1).max(50),
});

export const CandidateSource = z.enum(['precomputed', 'solver']);

export const CreateCuttingJobResponse = z.object({
  cuttingJobId: Id,
  workOrders: z.array(z.object({ workOrderId: Id, orderItemId: Id })),
  candidates: z.array(z.object({ candidateId: Id, source: CandidateSource, sheets: z.number().int().positive() })),
});

const Rect = { xMm: z.number(), yMm: z.number(), widthMm: z.number().positive(), lengthMm: z.number().positive() };

export const Layout = z.object({
  sheets: z.array(
    z.object({
      placements: z.array(z.object({ itemId: Id, ...Rect, rotated: z.boolean() })),
      waste: z.array(z.object(Rect)),
    }),
  ),
});

export const LayoutCandidate = z.object({
  id: Id,
  source: CandidateSource,
  solverCommit: z.string(),
  sheets: z.number().int().positive(),
  createdAt: z.iso.datetime({ offset: true }),
  layout: Layout,
});

/** Whether a released job's sheets are reserved, or why Inventory refused, so it awaits a retry. */
export const ReservationState = z.discriminatedUnion('status', [
  z.object({ status: z.literal('not-requested') }),
  z.object({ status: z.literal('reserved'), reservationId: Id }),
  z.object({ status: z.literal('awaiting'), refusal: z.object({ status: z.number().int(), code: z.string(), detail: z.string() }) }),
]);

export const WorkOrder = z.object({
  workOrderId: Id,
  revision: z.number().int().positive(),
  orderItemId: Id,
  orderItemRevision: z.number().int().positive(),
  quantity: z.number().int().positive(),
  status: z.enum(['released']),
  route: z.array(z.enum(['cut', 'fold'])),
});

/** How long a live solve may run and how it decides to stop (Quiet-Period Stop); with no time limit, the job's size sets the cap. */
export const SolveSettings = z.object({
  mode: z.enum(['interactive', 'background']),
  stopMethod: z.enum(['auto', 'quiet', 'fixed']),
  timeLimitSeconds: z.number().int().positive().optional(),
  minimumSeconds: z.number().int().nonnegative().optional(),
  memoryMb: z.number().int().positive().optional(),
});

/** POST /planning/cutting-jobs/{id}/solve: queue a live re-solve of a draft job (ADR 0009, ADR 0010). */
export const RequestSolveRequest = z.object({
  mode: SolveSettings.shape.mode.optional(),
  stopMethod: SolveSettings.shape.stopMethod.optional(),
  timeLimitSeconds: z.number().int().min(1).max(3600).optional(),
  /** `auto` only: no quiet stop before this, in place of the job size's minimum run; at most the time limit. */
  minimumSeconds: z.number().int().min(0).max(3600).optional(),
  /** The solve's memory limit; the worker's default (1 GiB) unless set, and refused above what the workers can give one solve. */
  memoryMb: z.number().int().min(256).max(2048).optional(),
});

/** 202: the solve is queued; LayoutCandidateReady or SolveFailed follows. */
export const RequestSolveResponse = z.object({ cuttingJobId: Id, solveJobId: Id, state: z.literal('queued'), settings: SolveSettings });

/** One live solve of a cutting job, and how it ended. */
export const SolveJob = z.object({
  id: Id,
  state: z.enum(['queued', 'running', 'done', 'failed']),
  attempts: z.number().int().nonnegative(),
  settings: SolveSettings,
  candidateId: Id.optional(),
  stopReason: z.enum(['finished', 'quiet-period', 'time-limit', 'memory-limit', 'crashed']).optional(),
  solverCommit: z.string().optional(),
  failure: z.string().optional(),
  createdAt: z.iso.datetime({ offset: true }),
  finishedAt: z.iso.datetime({ offset: true }).optional(),
  /** What the attempt that ended the solve measured (#124), done or failed: seconds on the worker's clock. */
  runSeconds: z.number().nonnegative().optional(),
  firstLayoutSeconds: z.number().nonnegative().optional(),
  /** The memory limit the solver ran under. */
  memoryLimitMb: z.number().int().positive().optional(),
  /** The solver's peak resident memory: a floor (sampled while it ran), absent when not measured. */
  peakMemoryMb: z.number().int().nonnegative().optional(),
});

/** GET /planning/cutting-jobs/{id}: the job with its work orders, candidates, solves and reservation. */
export const CuttingJob = z.object({
  id: Id,
  cuttingProfileRevisionId: Id,
  lotId: Id,
  status: z.enum(['draft', 'released']),
  createdAt: z.iso.datetime({ offset: true }),
  releasedCandidateId: Id.optional(),
  releasedAt: z.iso.datetime({ offset: true }).optional(),
  reservation: ReservationState,
  workOrders: z.array(WorkOrder),
  candidates: z.array(LayoutCandidate),
  solves: z.array(SolveJob),
});

/** GET /planning/cutting-jobs: every job in the workspace, newest first, without its layouts. */
export const CuttingJobSummary = CuttingJob.pick({ id: true, cuttingProfileRevisionId: true, lotId: true, status: true, createdAt: true });
export const CuttingJobList = z.array(CuttingJobSummary);

/** POST /planning/cutting-jobs/{id}/release: the planner releases one of the job's candidates. */
export const ReleaseCuttingJobRequest = z.object({ candidateId: Id });

/** The release, and the reservation that follows it in a transaction of its own. */
export const ReleaseCuttingJobResponse = z.object({
  cuttingJobId: Id,
  status: z.literal('released'),
  sheets: z.number().int().positive(),
  reservation: ReservationState,
});

/** POST /planning/cutting-jobs/{id}/reserve: retries the reservation of a released job awaiting one. */
export const ReserveCuttingJobResponse = z.object({ cuttingJobId: Id, reservation: ReservationState });

/**
 * POST /production/reports: demo step 5, the operator reports a cutting job's cut. Release A takes
 * only a cut that went as the released layout planned.
 */
export const ReportCutRequest = z.object({
  operation: z.literal('cut'),
  cuttingJobId: Id,
  stationId: Id,
  scrapLocationId: Id,
  sheetsConsumed: z.number().int().positive().max(10_000),
  parts: z.array(z.object({ workOrderId: Id, quantity: z.number().int().positive().max(1_000_000) })).min(1).max(50),
  scrapStrips: z.number().int().nonnegative().max(10_000),
});

export const ReportCutResponse = z.object({
  operation: z.literal('cut'),
  runId: Id,
  reportId: Id,
  partGroups: z.array(
    z.object({ partGroupId: Id, workOrderId: Id, orderItemId: Id, stockItemId: Id, pieces: z.number().int().positive() }),
  ),
  scrapStrips: z.number().int().nonnegative(),
});

/** POST /production/reports, a fold: demo step 6, the operator reports folding a whole cut part group. */
export const ReportFoldRequest = z.object({
  operation: z.literal('fold'),
  partGroupId: Id,
  stationId: Id,
  quantity: z.number().int().positive().max(1_000_000),
});

export const ReportFoldResponse = z.object({
  operation: z.literal('fold'),
  runId: Id,
  reportId: Id,
  partGroup: z.object({ partGroupId: Id, workOrderId: Id, orderItemId: Id, stockItemId: Id, pieces: z.number().int().positive() }),
});

/** POST /production/reports: a cut (step 5) or a fold (step 6), told apart by `operation`. */
export const ReportRequest = z.discriminatedUnion('operation', [ReportCutRequest, ReportFoldRequest]);
export const ReportResponse = z.discriminatedUnion('operation', [ReportCutResponse, ReportFoldResponse]);

/** GET /production/lineage: the order by its upstream id, and its source system when two share the id. */
export const LineageQuery = z.object({
  order: z.string().min(1).max(64),
  sourceSystem: z.string().min(1).max(64).optional(),
});

/** Demo step 7: an order traced from its parts, wherever they are now, back to the sheets they came from. */
export const OrderLineage = z.object({
  order: z.object({ orderId: Id, sourceSystem: z.string(), sourceOrderId: z.string(), customer: z.string(), status: z.string() }),
  items: z.array(
    z.object({
      orderItemId: Id,
      sourceLineId: z.string(),
      quantity: z.number().int().positive(),
      partGroups: z.array(
        z.object({
          partGroupId: Id,
          workOrderId: Id,
          state: z.enum(['cut', 'folded']),
          pieces: z.number().int().positive(),
          /** Held for the planner's decision: beyond what its work order now needs (Output Variance). */
          surplus: z.boolean(),
          /** The planner's decision on surplus, once made: kept as general stock, out of the order's demand. */
          disposition: z.enum(['general_stock']).optional(),
          runId: Id,
          operation: z.enum(['cut', 'fold', 'split']),
          reportedAt: z.iso.datetime({ offset: true }),
          madeFrom: Id.optional(),
          locations: z.array(z.object({ locationId: Id, code: z.string(), quantity: z.number().int().positive() })),
        }),
      ),
      cuts: z.array(
        z.object({
          runId: Id,
          cuttingJobId: Id,
          layoutCandidateId: Id,
          sheetsConsumed: z.number().int().positive(),
          lot: z.object({ lotId: Id, material: z.string(), thicknessMm: z.number().positive(), widthMm: z.number().int().positive(), lengthMm: z.number().int().positive() }),
        }),
      ),
    }),
  ),
});

/** GET /coordination/inbox: what a role has to know (alerts) at one station or all, newest first. */
export const InboxQuery = z.object({
  role: z.enum(['planner', 'warehouse', 'operator', 'supervisor']),
  stationId: Id.optional(),
});

export const Alert = z.object({
  id: Id,
  role: z.enum(['planner', 'warehouse', 'operator', 'supervisor']),
  stationId: Id.optional(),
  kind: z.enum(['order-revision-pending']),
  subject: z.object({ type: z.literal('order'), id: Id }),
  message: z.string(),
  details: z.record(z.string(), z.unknown()),
  raisedAt: z.iso.datetime({ offset: true }),
});

export const Task = z.object({
  id: Id,
  role: z.enum(['planner', 'warehouse', 'operator', 'supervisor']),
  stationId: Id.optional(),
  kind: z.enum(['order-revision-exception', 'revision-acknowledgment', 'surplus-decision']),
  subject: z.object({ type: z.enum(['order', 'work_order', 'part_group']), id: Id }),
  title: z.string(),
  details: z.record(z.string(), z.unknown()),
  state: z.enum(['open', 'claimed', 'resolved']),
  createdAt: z.iso.datetime({ offset: true }),
  claimedBy: z.object({ role: z.enum(['planner', 'warehouse', 'operator', 'supervisor']), name: z.string() }).optional(),
  claimedAt: z.iso.datetime({ offset: true }).optional(),
  resolvedAt: z.iso.datetime({ offset: true }).optional(),
  resolution: z.string().optional(),
});

/** A role's inbox: the tasks still open or claimed, oldest first, and its alerts, newest first. */
export const Inbox = z.object({ tasks: z.array(Task), alerts: z.array(Alert) });

/** POST /ordering/orders/{id}/revisions/{revision}/approve and /reject: the order approver's decision on a revision. */
export const DecideRevisionResponse = z.object({
  orderId: Id,
  revision: z.number().int().min(2),
  status: z.enum(['accepted', 'rejected']),
  /** The planner's exception task, when the order was already in production. */
  taskId: Id.optional(),
});

/**
 * GET /planning/work-order-revisions/proposal?orderItemId=…: what releasing a work order revision
 * for an order item's approved revision would do, for the planner to confirm (Work Order Revision).
 */
export const WorkOrderRevisionProposalQuery = z.object({ orderItemId: Id });

export const WorkOrderRevisionProposal = z.object({
  workOrderId: Id,
  cuttingJobId: Id,
  orderItemId: Id,
  orderItemRevision: z.number().int().positive(),
  /** The revision it would release. */
  revision: z.number().int().min(2),
  quantity: z.number().int().positive(),
  previousQuantity: z.number().int().positive(),
  /** The unfolded cut group divided where it lies: pieces that continue (none if 0) and surplus held. */
  split: z.object({
    sourcePartGroupId: Id,
    locationId: Id,
    locationCode: z.string(),
    pieces: z.number().int().positive(),
    continuing: z.number().int().nonnegative(),
    surplus: z.number().int().positive(),
  }),
});

/** POST /planning/work-order-revisions: the planner confirms the proposal for this quantity. */
export const ReleaseWorkOrderRevisionRequest = z.object({ orderItemId: Id, quantity: z.number().int().positive() });

export const ReleaseWorkOrderRevisionResponse = WorkOrderRevisionProposal.omit({ split: true }).extend({
  split: z.object({
    sourcePartGroupId: Id,
    locationId: Id,
    continuing: z.object({ partGroupId: Id, pieces: z.number().int().positive(), stockItemId: Id }).optional(),
    surplus: z.object({ partGroupId: Id, pieces: z.number().int().positive(), stockItemId: Id }),
  }),
  acknowledgmentTaskId: Id,
  surplusTaskId: Id,
});

/** A station (Station): a machine or work area, with its input and output locations and the operations it performs. */
export const Station = z.object({
  id: Id,
  code: z.string(),
  name: z.string(),
  inputLocationId: Id,
  outputLocationId: Id,
  operations: z.array(z.enum(['cut', 'fold'])).min(1),
});

/** GET /production/stations: the workspace's stations, by code. */
export const StationList = z.array(Station);

/** A surplus part group (Output Variance): parts beyond what their work order needs, with the planner's disposition once decided. */
export const SurplusGroup = z.object({
  partGroupId: Id,
  workOrderId: Id,
  orderItemId: Id,
  stockItemId: Id,
  pieces: z.number().int().positive(),
  /** The group it was split from. */
  madeFrom: Id,
  disposition: z.enum(['general_stock']).optional(),
  decidedAt: z.iso.datetime({ offset: true }).optional(),
  locations: z.array(z.object({ locationId: Id, code: z.string(), quantity: z.number().int() })),
});

/** GET /production/surplus-groups: every surplus group, oldest first. */
export const SurplusGroupList = z.array(SurplusGroup);

/** POST /production/surplus-groups/{id}/decision: the planner, holding the surplus task, decides. */
export const DecideSurplusRequest = z.object({ disposition: z.enum(['general_stock']) });

export const SurplusDecision = z.object({
  partGroupId: Id,
  disposition: z.enum(['general_stock']),
  decidedAt: z.iso.datetime({ offset: true }),
});

/** GET /coordination/tasks: every task still open or claimed, for any role, oldest first: what the supervisor watches. */
export const OpenTaskList = z.array(Task);

/** One step in an order's history, read from the event that recorded it: what happened, which role did it, and when. */
export const TimelineEntry = z.object({
  /** The event's outbox id. */
  id: z.string(),
  type: z.string(),
  /** Who did it: a demo role, or `system` for what no person did (an upstream import, a raised task or alert). */
  role: z.enum(['planner', 'warehouse', 'operator', 'supervisor', 'system']),
  summary: z.string(),
  occurredAt: z.iso.datetime({ offset: true }),
});

/** GET /ordering/orders/{id}/timeline: the order's events in the order they were recorded (ADR 0006). */
export const OrderTimeline = z.object({ orderId: Id, entries: z.array(TimelineEntry) });

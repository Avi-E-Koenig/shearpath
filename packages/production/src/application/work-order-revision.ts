import { event } from "@shearpath/contracts";
import {
  createTask,
  resolveTask,
  unresolvedTasksFor,
} from "@shearpath/coordination";
import { itemsForPlanning } from "@shearpath/ordering";
import { reviseWorkOrder, workOrderOfItem } from "@shearpath/planning";
import {
  DomainRefusal,
  recordEvent,
  type WorkspaceTx,
} from "@shearpath/platform";
import {
  balances,
  createStockItem,
  listLocations,
  post,
} from "@shearpath/stock-ledger";
import {
  insertLineage,
  insertPartGroup,
  insertRun,
  selectPartGroup,
  selectUnfoldedGroups,
} from "../infrastructure/production-sql.ts";

// Releasing a work order revision when its order item's approved revision asks for fewer parts than
// are already cut (Mid-Production Change Story, Work Order Revision). Planning owns work orders and
// Production owns the work in progress the revision changes, and Production already reads Planning,
// so the command that does both lives here. Release B handles reductions only, taken from the work
// order's one unfolded cut group, wherever it lies.

const refuse = (status: number, code: string, detail: string): never => {
  throw new DomainRefusal({ status, code, detail });
};

export interface WorkOrderRevisionProposal {
  readonly workOrderId: string;
  readonly cuttingJobId: string;
  readonly orderItemId: string;
  readonly orderItemRevision: number;
  readonly revision: number;
  readonly quantity: number;
  readonly previousQuantity: number;
  readonly split: {
    readonly sourcePartGroupId: string;
    readonly locationId: string;
    readonly locationCode: string;
    readonly pieces: number;
    readonly continuing: number;
    readonly surplus: number;
  };
}

/**
 * What releasing a work order revision for this order item's approved revision would do: the new
 * quantity, and the unfolded cut group divided where it lies into the pieces that continue and the
 * surplus held for the planner. Refused when the reduction can't come out of unfolded work in
 * progress: nothing already folded is ever taken back.
 */
export async function proposeWorkOrderRevision(
  tx: WorkspaceTx,
  orderItemId: string,
): Promise<WorkOrderRevisionProposal> {
  const workOrder = await workOrderOfItem(tx, orderItemId);
  const [item] = await itemsForPlanning(tx, [orderItemId]);
  if (!item)
    throw new Error(
      `work order ${workOrder.workOrderId} plans order item ${orderItemId}, which Ordering doesn't have`,
    );
  if (item.revision === workOrder.orderItemRevision) {
    refuse(
      409,
      "work-order-current",
      `the work order already plans revision ${item.revision} of the order item`,
    );
  }
  if (item.quantity >= workOrder.quantity) {
    refuse(
      409,
      "revision-not-a-reduction",
      `the order item now asks for ${item.quantity}, the work order plans ${workOrder.quantity}; release B revises reductions only`,
    );
  }
  const reduction = workOrder.quantity - item.quantity;

  const unfolded = await selectUnfoldedGroups(tx, workOrder.workOrderId);
  if (unfolded.length === 0) {
    refuse(
      409,
      "reduction-exceeds-unfolded-wip",
      `no unfolded cut parts are left to hold ${reduction} back from; finished work isn't taken back`,
    );
  }
  if (unfolded.length > 1)
    refuse(
      409,
      "several-unfolded-groups",
      "the work order has several unfolded part groups; release B splits one",
    );
  const group = (await selectPartGroup(tx, unfolded[0]!))!;
  if (reduction > group.pieces) {
    refuse(
      409,
      "reduction-exceeds-unfolded-wip",
      `${reduction} parts are to be held back, but only ${group.pieces} are unfolded`,
    );
  }
  // Split only where the pieces rest: a transfer in flight would then receive an item no one holds.
  const held = await balances(tx, { itemId: group.stockItemId });
  const location =
    held.length === 1
      ? (await listLocations(tx)).find(
          (found) => found.id === held[0]!.locationId,
        )
      : undefined;
  if (
    !location ||
    held[0]!.quantity !== group.pieces ||
    location.type === "in_transit"
  ) {
    refuse(
      409,
      "parts-not-in-one-place",
      "the part group is in transit or spread over several places; receive it before revising",
    );
  }
  const { id: locationId, code: locationCode } = location!;
  return {
    workOrderId: workOrder.workOrderId,
    cuttingJobId: workOrder.cuttingJobId,
    orderItemId,
    orderItemRevision: item.revision,
    revision: workOrder.revision + 1,
    quantity: item.quantity,
    previousQuantity: workOrder.quantity,
    split: {
      sourcePartGroupId: group.id,
      locationId,
      locationCode,
      pieces: group.pieces,
      continuing: group.pieces - reduction,
      surplus: reduction,
    },
  };
}

export interface ReleaseWorkOrderRevision {
  readonly orderItemId: string;
  /** The quantity the planner confirms, as the proposal showed it. */
  readonly quantity: number;
}

export interface WorkOrderRevisionReleased extends Omit<
  WorkOrderRevisionProposal,
  "split"
> {
  readonly split: {
    readonly sourcePartGroupId: string;
    readonly locationId: string;
    readonly continuing?: {
      partGroupId: string;
      pieces: number;
      stockItemId: string;
    };
    readonly surplus: {
      partGroupId: string;
      pieces: number;
      stockItemId: string;
    };
  };
  readonly acknowledgmentTaskId: string;
  readonly surplusTaskId: string;
}

/**
 * The planner releases the proposed work order revision, resolving the order's exception they
 * claimed. In one unit of work: the work order's next revision; the unfolded group divided where it
 * lies by one balanced ledger split (nothing moves); the station holding it told to acknowledge the
 * changed instructions before folding more; and the surplus held for the planner's decision, never
 * credited to the order (Revision Floor Notification, Output Variance).
 */
export async function releaseWorkOrderRevision(
  tx: WorkspaceTx,
  command: ReleaseWorkOrderRevision,
): Promise<WorkOrderRevisionReleased> {
  const proposal = await proposeWorkOrderRevision(tx, command.orderItemId);
  if (command.quantity !== proposal.quantity) {
    refuse(
      409,
      "quantity-not-proposed",
      `the order item's approved revision asks for ${proposal.quantity}, not ${command.quantity}`,
    );
  }
  const [item] = await itemsForPlanning(tx, [command.orderItemId]);
  const { orderId, sourceOrderId } = item!;
  const exception = (
    await unresolvedTasksFor(tx, { type: "order", id: orderId })
  ).find((task) => task.kind === "order-revision-exception");
  if (!exception)
    refuse(
      409,
      "exception-not-open",
      `${sourceOrderId} has no open revision exception to resolve`,
    );
  const quantities = `${proposal.previousQuantity} → ${proposal.quantity}`;
  await resolveTask(tx, {
    taskId: exception!.id,
    by: "planner",
    resolution: `released work order revision ${proposal.revision}: ${quantities}, ${proposal.split.surplus} held as surplus`,
  });

  const workOrder = await workOrderOfItem(tx, command.orderItemId);
  const revision = await reviseWorkOrder(tx, workOrder, {
    quantity: proposal.quantity,
    orderItemRevision: proposal.orderItemRevision,
  });

  const source = (await selectPartGroup(tx, proposal.split.sourcePartGroupId))!;
  const { locationId, locationCode } = proposal.split;
  const runId = await insertRun(tx, {
    operation: "split",
    cuttingJobId: source.cuttingJobId,
    inputLocationId: locationId,
    outputLocationId: locationId,
    sourcePartGroupId: source.id,
  });
  const divide = async (pieces: number, surplus: boolean) => {
    const stockItemId = await createStockItem(tx, "pieces", "production");
    const partGroupId = await insertPartGroup(tx, {
      runId,
      workOrderId: source.workOrderId,
      orderItemId: source.orderItemId,
      state: "cut",
      stockItemId,
      pieces,
      surplus,
    });
    await insertLineage(tx, {
      partGroupId,
      source: { kind: "part_group", id: source.id },
      cuttingJobId: source.cuttingJobId,
      layoutCandidateId: source.layoutCandidateId,
    });
    return { partGroupId, pieces, stockItemId };
  };
  const continuing =
    proposal.split.continuing > 0
      ? await divide(proposal.split.continuing, false)
      : undefined;
  const surplus = await divide(proposal.split.surplus, true);
  await post(tx, "split", [
    { itemId: source.stockItemId, locationId, quantity: -source.pieces },
    ...(continuing
      ? [
          {
            itemId: continuing.stockItemId,
            locationId,
            quantity: continuing.pieces,
          },
        ]
      : []),
    { itemId: surplus.stockItemId, locationId, quantity: surplus.pieces },
  ]);

  const split = {
    sourcePartGroupId: source.id,
    locationId,
    ...(continuing && {
      continuing: {
        partGroupId: continuing.partGroupId,
        pieces: continuing.pieces,
      },
    }),
    surplus: { partGroupId: surplus.partGroupId, pieces: surplus.pieces },
  };
  await recordEvent(
    tx,
    event("WorkOrderRevisionReleased", 1, {
      workOrderId: proposal.workOrderId,
      revision,
      cuttingJobId: proposal.cuttingJobId,
      orderItemId: proposal.orderItemId,
      orderItemRevision: proposal.orderItemRevision,
      quantity: proposal.quantity,
      previousQuantity: proposal.previousQuantity,
      split,
    }),
  );

  const continuingText = continuing
    ? `continue with ${continuing.pieces}`
    : "none continue";
  const acknowledgmentTaskId = await createTask(tx, {
    role: "operator",
    stationId: locationId,
    kind: "revision-acknowledgment",
    subject: { type: "work_order", id: proposal.workOrderId },
    title: `${sourceOrderId}: work order revision ${revision}, ${quantities}. At ${locationCode}, ${continuingText}; hold ${surplus.pieces} as surplus. Acknowledge before folding.`,
    details: {
      sourceOrderId,
      revision,
      quantity: proposal.quantity,
      previousQuantity: proposal.previousQuantity,
      split,
    },
  });
  const surplusTaskId = await createTask(tx, {
    role: "planner",
    kind: "surplus-decision",
    subject: { type: "part_group", id: surplus.partGroupId },
    title: `${sourceOrderId}: ${surplus.pieces} surplus parts held at ${locationCode}. Decide what happens to them.`,
    details: {
      sourceOrderId,
      pieces: surplus.pieces,
      locationId,
      workOrderId: proposal.workOrderId,
    },
  });

  const {
    workOrderId,
    cuttingJobId,
    orderItemId,
    orderItemRevision,
    quantity,
    previousQuantity,
  } = proposal;
  // The caller gets each new group's ledger item too, which later transfers move.
  const made = {
    sourcePartGroupId: source.id,
    locationId,
    ...(continuing && { continuing }),
    surplus,
  };
  return {
    workOrderId,
    cuttingJobId,
    orderItemId,
    orderItemRevision,
    revision,
    quantity,
    previousQuantity,
    split: made,
    acknowledgmentTaskId,
    surplusTaskId,
  };
}

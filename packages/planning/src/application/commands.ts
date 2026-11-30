import { event } from '@shearpath/contracts';
import { getLot, reserve } from '@shearpath/inventory';
import { itemsForPlanning } from '@shearpath/ordering';
import { DomainRefusal, type Refusal, recordEvent, type WorkspaceTx } from '@shearpath/platform';
import { type LayoutInstance, precomputedLayout, validateLayout } from '@shearpath/solver-adapter';
import { materialMismatch, ROUTES, type RouteName } from '../domain/routes.ts';
import {
  insertWorkOrderRevision,
  type ItemWorkOrder,
  type CuttingProfile,
  insertCandidate,
  insertCuttingJob,
  insertCuttingProfile,
  insertWorkOrder,
  markReleased,
  recordReservation,
  selectCandidate,
  selectCuttingJob,
  selectCuttingProfile,
  selectPlannedOrderItems,
} from '../infrastructure/planning-sql.ts';

// Planning's commands. Each runs inside the caller's unit of work (ADR 0011). Orders and lots are
// read only through Ordering's and Inventory's published APIs, and sheets are claimed only through
// Inventory's reserve (architecture.md §2).

export type CreateCuttingProfile = Omit<CuttingProfile, 'id' | 'cuttingProfileId' | 'revision'>;

/** Revision 1 of a new cutting profile (Cutting Profile). */
export async function createCuttingProfile(tx: WorkspaceTx, command: CreateCuttingProfile): Promise<{ cuttingProfileRevisionId: string }> {
  return { cuttingProfileRevisionId: await insertCuttingProfile(tx, command) };
}

export interface CreateCuttingJob {
  readonly cuttingProfileRevisionId: string;
  /** The lot the job's sheets are drawn from (Lot Selection Policy: pinned lot). */
  readonly lotId: string;
  /** Accepted order items, each planned whole through its route. */
  readonly items: readonly { readonly orderItemId: string; readonly route: RouteName }[];
}

export interface CreatedCuttingJob {
  readonly cuttingJobId: string;
  readonly workOrders: { workOrderId: string; orderItemId: string }[];
  readonly candidates: { candidateId: string; source: 'precomputed' | 'solver'; sheets: number }[];
}

const refuse = (status: number, code: string, detail: string): never => {
  throw new DomainRefusal({ status, code, detail });
};

/**
 * Demo step 3: a cutting job for accepted order items, cut from one lot under one profile. Each
 * item becomes a released work order (revision 1) through its route. When PackingSolver's pinned
 * layout fits the job exactly, it becomes the job's first candidate, once it passes the same
 * independent validation as a live result (ADR 0005, ADR 0009); otherwise the job waits for a solve.
 */
export async function createCuttingJob(tx: WorkspaceTx, command: CreateCuttingJob): Promise<CreatedCuttingJob> {
  const profile =
    (await selectCuttingProfile(tx, command.cuttingProfileRevisionId)) ??
    refuse(404, 'cutting-profile-not-found', 'no such cutting profile revision');
  const lot = (await getLot(tx, command.lotId)) ?? refuse(404, 'lot-not-found', 'no such lot');

  const ids = command.items.map((item) => item.orderItemId);
  if (new Set(ids).size !== ids.length) refuse(422, 'order-item-repeated', 'an order item appears more than once in the job');
  const found = await itemsForPlanning(tx, ids);
  const missing = ids.filter((id) => !found.some((item) => item.orderItemId === id));
  if (missing.length > 0) refuse(404, 'order-item-not-found', `no such order item: ${missing.join(', ')}`);
  const items = ids.map((id) => found.find((item) => item.orderItemId === id)!);
  for (const item of items) {
    if (item.orderStatus !== 'accepted') {
      refuse(409, 'order-not-accepted', `order ${item.sourceOrderId} is ${item.orderStatus.replace('_', ' ')}; only accepted demand is planned`);
    }
    const mismatch = materialMismatch(lot, item);
    if (mismatch) refuse(422, 'material-mismatch', `order ${item.sourceOrderId}'s item can't be cut from this lot: ${mismatch}`);
  }
  const planned = await selectPlannedOrderItems(tx, ids);
  if (planned.length > 0) refuse(409, 'order-item-already-planned', `already in a work order: ${planned.join(', ')}`);

  const cuttingJobId = await insertCuttingJob(tx, { cuttingProfileRevisionId: profile.id, lotId: lot.id });
  const workOrders = [];
  for (const [position, { orderItemId, route }] of command.items.entries()) {
    const item = items[position]!;
    const workOrderId = await insertWorkOrder(tx, {
      cuttingJobId,
      position,
      orderItemId,
      orderItemRevision: item.revision,
      quantity: item.quantity,
      route: ROUTES[route],
    });
    workOrders.push({ workOrderId, orderItemId, quantity: item.quantity, route: [...ROUTES[route]] });
  }
  await recordEvent(
    tx,
    event('CuttingJobCreated', 1, { cuttingJobId, cuttingProfileRevisionId: profile.id, lotId: lot.id, workOrders }),
  );

  // The job as the solver sees it: the lot's free sheets, and each work order's item.
  const instance: LayoutInstance = {
    sheet: { widthMm: lot.widthMm, lengthMm: lot.lengthMm, count: lot.free },
    items: items.map((item) => ({
      id: item.orderItemId,
      widthMm: item.widthMm,
      lengthMm: item.lengthMm,
      quantity: item.quantity,
      rotationAllowed: item.rotationAllowed,
    })),
    stages: profile.stages,
  };
  const candidates: CreatedCuttingJob['candidates'] = [];
  const pinned = precomputedLayout(instance, profile);
  if (pinned) {
    // The pinned layout fits this job's demand, so a failed check means it can't be cut from this
    // lot as it stands (too few free sheets, say): refuse rather than leave a job nobody can release.
    const validation = validateLayout(instance, pinned.certificate);
    if (!validation.ok) refuse(422, 'precomputed-layout-invalid', `the demo layout can't be used here: ${validation.problems.join('; ')}`);
    const { layout } = validation as Extract<typeof validation, { ok: true }>;
    const candidateId = await insertCandidate(tx, {
      cuttingJobId,
      source: 'precomputed',
      solverCommit: pinned.solverCommit,
      certificate: pinned.certificate,
      layout,
    });
    const sheets = layout.sheets.length;
    await recordEvent(tx, event('LayoutCandidateReady', 1, { cuttingJobId, candidateId, source: 'precomputed', sheets }));
    candidates.push({ candidateId, source: 'precomputed', sheets });
  }
  return { cuttingJobId, workOrders: workOrders.map(({ workOrderId, orderItemId }) => ({ workOrderId, orderItemId })), candidates };
}

/**
 * The planner releases one of a draft job's candidates (Layout Candidate). Only the release is
 * recorded here; its sheets are reserved next, in a transaction of their own (architecture.md §4).
 */
export async function releaseCuttingJob(
  tx: WorkspaceTx,
  command: { readonly cuttingJobId: string; readonly candidateId: string },
): Promise<{ status: 'released'; sheets: number }> {
  const job = (await selectCuttingJob(tx, command.cuttingJobId)) ?? refuse(404, 'cutting-job-not-found', 'no such cutting job');
  if (job.status !== 'draft') refuse(409, 'cutting-job-already-released', 'the cutting job was already released');
  const candidate =
    (await selectCandidate(tx, job.id, command.candidateId)) ??
    refuse(404, 'candidate-not-found', 'the cutting job has no such layout candidate');
  if (!(await markReleased(tx, job.id, candidate.id))) refuse(409, 'cutting-job-already-released', 'the cutting job was released meanwhile');
  await recordEvent(tx, event('LayoutReleased', 1, { cuttingJobId: job.id, candidateId: candidate.id, sheets: candidate.sheets }));
  return { status: 'released', sheets: candidate.sheets };
}

export type ReservationState =
  | { readonly status: 'not-requested' }
  | { readonly status: 'reserved'; readonly reservationId: string }
  | { readonly status: 'awaiting'; readonly refusal: Refusal };

/**
 * Reserves a released job's sheets from its lot through Inventory (ADR 0004). If Inventory refuses,
 * the release stands and the job awaits a reservation, with the refusal kept; running this again
 * retries. Once reserved, it changes nothing and answers with the reservation.
 */
export async function reserveForCuttingJob(
  tx: WorkspaceTx,
  command: { readonly cuttingJobId: string },
): Promise<Exclude<ReservationState, { status: 'not-requested' }>> {
  const job = (await selectCuttingJob(tx, command.cuttingJobId)) ?? refuse(404, 'cutting-job-not-found', 'no such cutting job');
  if (job.status !== 'released') refuse(409, 'cutting-job-not-released', 'only a released cutting job has sheets to reserve');
  if (job.reservationId) return { status: 'reserved', reservationId: job.reservationId };

  const candidate = (await selectCandidate(tx, job.id, job.releasedCandidateId!))!;
  try {
    // Inventory's reserve checks before it writes anything, so a refusal leaves no partial claim.
    const { reservationId } = await reserve(tx, { lotId: job.lotId, sheets: candidate.sheets, cuttingJobId: job.id });
    await recordReservation(tx, job.id, { reservationId });
    return { status: 'reserved', reservationId };
  } catch (error) {
    if (!(error instanceof DomainRefusal)) throw error;
    await recordReservation(tx, job.id, { refusal: error.refusal });
    return { status: 'awaiting', refusal: error.refusal };
  }
}

/**
 * Writes a work order's next revision (Work Order Revision): the same job, position and route, the
 * new quantity for the order item's new revision. Earlier revisions stay, and the work already done
 * keeps pointing at them. The caller records why, with the work in progress it changes.
 */
export const reviseWorkOrder = (tx: WorkspaceTx, current: ItemWorkOrder, next: { quantity: number; orderItemRevision: number }): Promise<number> =>
  insertWorkOrderRevision(tx, current, next);

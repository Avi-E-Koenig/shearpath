import { DomainRefusal, type WorkspaceTx } from '@shearpath/platform';
import {
  type Candidate,
  type CuttingProfile,
  selectCandidates,
  selectCuttingJob,
  selectCuttingJobs,
  type CuttingJobSummaryRow,
  selectCuttingProfiles,
  selectPlannedOrderItems,
  selectItemWorkOrders,
  type ItemWorkOrder,
  selectWorkOrders,
  type WorkOrder,
} from '../infrastructure/planning-sql.ts';
import { type SolveJob, selectSolveJobs } from '../infrastructure/solve-sql.ts';
import type { ReservationState } from './commands.ts';

/** Every cutting profile revision, for the planner's choice. */
export const listCuttingProfiles = (tx: WorkspaceTx): Promise<CuttingProfile[]> => selectCuttingProfiles(tx);

/** The order items among these that a work order already plans: how others learn an order is in production. */
export const plannedOrderItems = (tx: WorkspaceTx, orderItemIds: readonly string[]): Promise<string[]> =>
  selectPlannedOrderItems(tx, orderItemIds);

/** Every cutting job, newest first, for the planner's and operator's lists. */
export const listCuttingJobs = (tx: WorkspaceTx): Promise<CuttingJobSummaryRow[]> => selectCuttingJobs(tx);

export interface CuttingJob {
  readonly id: string;
  readonly cuttingProfileRevisionId: string;
  readonly lotId: string;
  readonly status: 'draft' | 'released';
  readonly createdAt: string;
  readonly releasedCandidateId?: string;
  readonly releasedAt?: string;
  readonly reservation: ReservationState;
  readonly workOrders: WorkOrder[];
  readonly candidates: Candidate[];
  /** Live solves asked for, oldest first, with how each ended. */
  readonly solves: SolveJob[];
}

/** A cutting job with its work orders, candidates, solves and reservation, for the planner's view. */
export async function getCuttingJob(tx: WorkspaceTx, cuttingJobId: string): Promise<CuttingJob> {
  const job = await selectCuttingJob(tx, cuttingJobId);
  if (!job) throw new DomainRefusal({ status: 404, code: 'cutting-job-not-found', detail: 'no such cutting job' });
  const { reservationId, reservationRefusal, ...rest } = job;
  const reservation: ReservationState = reservationId
    ? { status: 'reserved', reservationId }
    : reservationRefusal
      ? { status: 'awaiting', refusal: reservationRefusal }
      : { status: 'not-requested' };
  return {
    ...rest,
    reservation,
    workOrders: await selectWorkOrders(tx, job.id),
    candidates: await selectCandidates(tx, job.id),
    solves: await selectSolveJobs(tx, job.id),
  };
}

/** The work order planning an order item, at its latest revision (release A plans each item once, whole). */
export async function workOrderOfItem(tx: WorkspaceTx, orderItemId: string): Promise<ItemWorkOrder> {
  const [workOrder, ...more] = await selectItemWorkOrders(tx, orderItemId);
  if (!workOrder) throw new DomainRefusal({ status: 404, code: 'work-order-not-found', detail: 'no work order plans this order item' });
  if (more.length > 0) throw new Error(`order item ${orderItemId} has ${more.length + 1} work orders; release A plans each item once`);
  return workOrder;
}


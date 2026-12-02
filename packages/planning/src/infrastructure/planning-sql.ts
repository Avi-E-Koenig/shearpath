import type { Refusal } from '@shearpath/platform';
import { json, sql, type WorkspaceTx } from '@shearpath/platform';
import type { Certificate, Layout } from '@shearpath/solver-adapter';
import { z } from 'zod';
import type { Operation } from '../domain/routes.ts';

// Planning's SQL (ADR 0018): cutting profiles, cutting jobs, work orders, routes and layout
// candidates. Rows parsed with zod; workspace_id comes from the transaction's workspace.

const IdRow = z.object({ id: z.uuid() });
const Timestamp = z.coerce.date().transform((date) => date.toISOString());
const Decimal = z.coerce.number(); // numeric arrives as text
const absentIfNull = <T extends z.ZodType>(schema: T) => schema.nullable().transform((value) => value ?? undefined);

export const CuttingProfileRow = z.object({
  id: z.uuid(),
  cuttingProfileId: z.uuid(),
  revision: z.number().int().positive(),
  name: z.string(),
  kerfMm: Decimal,
  edgeTrimMm: Decimal,
  stages: z.number().int().positive(),
  firstCut: z.enum(['any', 'vertical', 'horizontal']),
});
export type CuttingProfile = z.infer<typeof CuttingProfileRow>;

const profileColumns = sql`id, cutting_profile_id as "cuttingProfileId", revision, name, kerf_mm as "kerfMm",
  edge_trim_mm as "edgeTrimMm", stages, first_cut as "firstCut"`.text;

export async function insertCuttingProfile(
  tx: WorkspaceTx,
  profile: Omit<CuttingProfile, 'id' | 'cuttingProfileId' | 'revision'>,
): Promise<string> {
  const rows = await tx.query(sql`
    insert into planning.cutting_profile_revision (revision, name, kerf_mm, edge_trim_mm, stages, first_cut)
    values (1, ${profile.name}, ${profile.kerfMm}, ${profile.edgeTrimMm}, ${profile.stages}, ${profile.firstCut})
    returning id
  `);
  return IdRow.parse(rows[0]).id;
}

export async function selectCuttingProfile(tx: WorkspaceTx, id: string): Promise<CuttingProfile | undefined> {
  const rows = await tx.query({ text: `select ${profileColumns} from planning.cutting_profile_revision where id = $1`, values: [id] });
  return rows[0] && CuttingProfileRow.parse(rows[0]);
}

export async function selectCuttingProfiles(tx: WorkspaceTx): Promise<CuttingProfile[]> {
  const rows = await tx.query({
    text: `select ${profileColumns} from planning.cutting_profile_revision order by created_at, name, revision`,
    values: [],
  });
  return z.array(CuttingProfileRow).parse(rows);
}

export async function insertCuttingJob(tx: WorkspaceTx, job: { cuttingProfileRevisionId: string; lotId: string }): Promise<string> {
  const rows = await tx.query(sql`
    insert into planning.cutting_job (cutting_profile_revision_id, lot_id)
    values (${job.cuttingProfileRevisionId}, ${job.lotId})
    returning id
  `);
  return IdRow.parse(rows[0]).id;
}

/** Revision 1 of a released work order and its route; returns the work order's identity. */
export async function insertWorkOrder(
  tx: WorkspaceTx,
  workOrder: { cuttingJobId: string; position: number; orderItemId: string; orderItemRevision: number; quantity: number; route: readonly Operation[] },
): Promise<string> {
  const rows = await tx.query(sql`
    insert into planning.work_order_revision (revision, cutting_job_id, position, order_item_id, order_item_revision, quantity)
    values (1, ${workOrder.cuttingJobId}, ${workOrder.position}, ${workOrder.orderItemId}, ${workOrder.orderItemRevision}, ${workOrder.quantity})
    returning id, work_order_id as "workOrderId"
  `);
  const { id, workOrderId } = z.object({ id: z.uuid(), workOrderId: z.uuid() }).parse(rows[0]);
  for (const [position, operation] of workOrder.route.entries()) {
    await tx.query(sql`
      insert into planning.route_step (work_order_revision_id, position, operation) values (${id}, ${position}, ${operation})
    `);
  }
  return workOrderId;
}

/** The order items among these that already have a work order. */
export async function selectPlannedOrderItems(tx: WorkspaceTx, orderItemIds: readonly string[]): Promise<string[]> {
  const rows = await tx.query(sql`
    select distinct order_item_id as id from planning.work_order_revision where order_item_id = any(${orderItemIds}::uuid[])
  `);
  return z.array(IdRow).parse(rows).map((row) => row.id);
}

export async function insertCandidate(
  tx: WorkspaceTx,
  candidate: {
    cuttingJobId: string;
    source: 'precomputed' | 'solver';
    solverCommit: string;
    certificate: Certificate;
    layout: Layout;
  },
): Promise<string> {
  const rows = await tx.query(sql`
    insert into planning.layout_candidate (cutting_job_id, source, solver_commit, certificate, layout, sheets)
    values (${candidate.cuttingJobId}, ${candidate.source}, ${candidate.solverCommit}, ${json(candidate.certificate)}::jsonb,
            ${json(candidate.layout)}::jsonb, ${candidate.layout.sheets.length})
    returning id
  `);
  return IdRow.parse(rows[0]).id;
}

const RefusalRow = z.object({ status: z.number().int(), code: z.string(), detail: z.string() });

export const CuttingJobRow = z.object({
  id: z.uuid(),
  cuttingProfileRevisionId: z.uuid(),
  lotId: z.uuid(),
  status: z.enum(['draft', 'released']),
  createdAt: Timestamp,
  releasedCandidateId: absentIfNull(z.uuid()),
  releasedAt: absentIfNull(Timestamp),
  reservationId: absentIfNull(z.uuid()),
  reservationRefusal: absentIfNull(RefusalRow),
});
export type CuttingJobState = z.infer<typeof CuttingJobRow>;

export async function selectCuttingJob(tx: WorkspaceTx, id: string): Promise<CuttingJobState | undefined> {
  const rows = await tx.query(sql`
    select id, cutting_profile_revision_id as "cuttingProfileRevisionId", lot_id as "lotId", status, created_at as "createdAt",
           released_candidate_id as "releasedCandidateId", released_at as "releasedAt", reservation_id as "reservationId",
           reservation_refusal as "reservationRefusal"
    from planning.cutting_job where id = ${id}
  `);
  return rows[0] && CuttingJobRow.parse(rows[0]);
}

/** Every cutting job in the workspace, newest first. */
export async function selectCuttingJobs(tx: WorkspaceTx): Promise<CuttingJobSummaryRow[]> {
  const rows = await tx.query(sql`
    select id, cutting_profile_revision_id as "cuttingProfileRevisionId", lot_id as "lotId", status, created_at as "createdAt"
    from planning.cutting_job order by created_at desc, id
  `);
  return z.array(CuttingJobSummaryRow).parse(rows);
}

const CuttingJobSummaryRow = CuttingJobRow.pick({ id: true, cuttingProfileRevisionId: true, lotId: true, status: true, createdAt: true });
export type CuttingJobSummaryRow = z.infer<typeof CuttingJobSummaryRow>;

/** Releases a draft job with one of its candidates. False if it was no longer a draft. */
export async function markReleased(tx: WorkspaceTx, jobId: string, candidateId: string): Promise<boolean> {
  const rows = await tx.query(sql`
    update planning.cutting_job set status = 'released', released_candidate_id = ${candidateId}, released_at = now()
    where id = ${jobId} and status = 'draft'
    returning id
  `);
  return rows.length === 1;
}

/** Records the reservation of a released job's sheets, or why Inventory refused it. */
export async function recordReservation(
  tx: WorkspaceTx,
  jobId: string,
  outcome: { reservationId: string } | { refusal: Refusal },
): Promise<void> {
  const reservationId = 'reservationId' in outcome ? outcome.reservationId : null;
  const refusal = 'refusal' in outcome ? json(outcome.refusal) : null;
  await tx.query(sql`
    update planning.cutting_job set reservation_id = ${reservationId}, reservation_refusal = ${refusal}::jsonb
    where id = ${jobId} and status = 'released' and reservation_id is null
  `);
}

const Rect = { xMm: z.number(), yMm: z.number(), widthMm: z.number(), lengthMm: z.number() };
/** A stored layout, as validation read it from the certificate (solver-adapter's Layout). */
const LayoutRow = z.object({
  sheets: z.array(
    z.object({
      placements: z.array(z.object({ itemId: z.string(), ...Rect, rotated: z.boolean() })),
      waste: z.array(z.object(Rect)),
    }),
  ),
});

const CandidateRow = z.object({
  id: z.uuid(),
  source: z.enum(['precomputed', 'solver']),
  solverCommit: z.string(),
  sheets: z.number().int().positive(),
  layout: LayoutRow,
  createdAt: Timestamp,
});
export type Candidate = z.infer<typeof CandidateRow>;

export async function selectCandidates(tx: WorkspaceTx, jobId: string): Promise<Candidate[]> {
  const rows = await tx.query(sql`
    select id, source, solver_commit as "solverCommit", sheets, layout, created_at as "createdAt"
    from planning.layout_candidate where cutting_job_id = ${jobId}
    order by created_at, id
  `);
  return z.array(CandidateRow).parse(rows);
}

export async function selectCandidate(tx: WorkspaceTx, jobId: string, candidateId: string): Promise<Candidate | undefined> {
  const rows = await tx.query(sql`
    select id, source, solver_commit as "solverCommit", sheets, layout, created_at as "createdAt"
    from planning.layout_candidate where cutting_job_id = ${jobId} and id = ${candidateId}
  `);
  return rows[0] && CandidateRow.parse(rows[0]);
}

const WorkOrderRow = z.object({
  workOrderId: z.uuid(),
  revision: z.number().int().positive(),
  orderItemId: z.uuid(),
  orderItemRevision: z.number().int().positive(),
  quantity: z.number().int().positive(),
  status: z.enum(['released']),
  route: z.array(z.enum(['cut', 'fold'])),
});
export type WorkOrder = z.infer<typeof WorkOrderRow>;

export async function selectWorkOrders(tx: WorkspaceTx, jobId: string): Promise<WorkOrder[]> {
  const rows = await tx.query(sql`
    select w.work_order_id as "workOrderId", w.revision, w.order_item_id as "orderItemId",
           w.order_item_revision as "orderItemRevision", w.quantity, w.status,
           coalesce((select json_agg(s.operation order by s.position) from planning.route_step s
                     where s.workspace_id = w.workspace_id and s.work_order_revision_id = w.id), '[]') as route
    from planning.work_order_revision w
    where w.cutting_job_id = ${jobId}
      and w.revision = (select max(latest.revision) from planning.work_order_revision latest
                        where latest.workspace_id = w.workspace_id and latest.work_order_id = w.work_order_id)
    order by w.position
  `);
  return z.array(WorkOrderRow).parse(rows);
}

const ItemWorkOrderRow = z.object({
  id: z.uuid(),
  workOrderId: z.uuid(),
  revision: z.number().int().positive(),
  cuttingJobId: z.uuid(),
  position: z.number().int().nonnegative(),
  orderItemId: z.uuid(),
  orderItemRevision: z.number().int().positive(),
  quantity: z.number().int().positive(),
  route: z.array(z.enum(['cut', 'fold'])),
});
export type ItemWorkOrder = z.infer<typeof ItemWorkOrderRow>;

/** The latest revision of each work order planning this order item (release A: at most one). */
export async function selectItemWorkOrders(tx: WorkspaceTx, orderItemId: string): Promise<ItemWorkOrder[]> {
  const rows = await tx.query(sql`
    select w.id, w.work_order_id as "workOrderId", w.revision, w.cutting_job_id as "cuttingJobId", w.position,
           w.order_item_id as "orderItemId", w.order_item_revision as "orderItemRevision", w.quantity,
           coalesce((select json_agg(s.operation order by s.position) from planning.route_step s
                     where s.workspace_id = w.workspace_id and s.work_order_revision_id = w.id), '[]') as route
    from planning.work_order_revision w
    where w.order_item_id = ${orderItemId}
      and w.revision = (select max(latest.revision) from planning.work_order_revision latest
                        where latest.workspace_id = w.workspace_id and latest.work_order_id = w.work_order_id)
    order by w.created_at
  `);
  return z.array(ItemWorkOrderRow).parse(rows);
}

/** The next revision of a work order: same job, position and route, a new quantity for a new order item revision. */
export async function insertWorkOrderRevision(
  tx: WorkspaceTx,
  current: ItemWorkOrder,
  next: { quantity: number; orderItemRevision: number },
): Promise<number> {
  const revision = current.revision + 1;
  const rows = await tx.query(sql`
    insert into planning.work_order_revision
      (work_order_id, revision, cutting_job_id, position, order_item_id, order_item_revision, quantity)
    values (${current.workOrderId}, ${revision}, ${current.cuttingJobId}, ${current.position}, ${current.orderItemId},
            ${next.orderItemRevision}, ${next.quantity})
    returning id
  `);
  const { id } = IdRow.parse(rows[0]);
  for (const [position, operation] of current.route.entries()) {
    await tx.query(sql`
      insert into planning.route_step (work_order_revision_id, position, operation) values (${id}, ${position}, ${operation})
    `);
  }
  return revision;
}

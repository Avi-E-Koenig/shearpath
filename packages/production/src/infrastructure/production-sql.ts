import { json, sql, Timestamp, type WorkspaceTx } from '@shearpath/platform';
import { type Actor, Operation } from '@shearpath/contracts';
import { z } from 'zod';

// Production's SQL (ADR 0018): stations, runs, reports, part groups, scrap and lineage links. Rows parsed
// with zod; workspace_id comes from the transaction's workspace.

const IdRow = z.object({ id: z.uuid() });

const StationRow = z.object({
  id: z.uuid(),
  code: z.string(),
  name: z.string(),
  inputLocationId: z.uuid(),
  outputLocationId: z.uuid(),
  operations: z.array(Operation).min(1),
});
export type Station = z.infer<typeof StationRow>;

export async function insertStation(tx: WorkspaceTx, station: Omit<Station, 'id'>): Promise<string> {
  const rows = await tx.query(sql`
    insert into production.station (code, name, input_location_id, output_location_id, operations)
    values (${station.code}, ${station.name}, ${station.inputLocationId}, ${station.outputLocationId}, ${station.operations})
    returning id
  `);
  return IdRow.parse(rows[0]).id;
}

export async function selectStation(tx: WorkspaceTx, id: string): Promise<Station | undefined> {
  const rows = await tx.query(sql`
    select id, code, name, input_location_id as "inputLocationId", output_location_id as "outputLocationId", operations
    from production.station where id = ${id}
  `);
  return rows[0] && StationRow.parse(rows[0]);
}

export async function selectStations(tx: WorkspaceTx): Promise<Station[]> {
  const rows = await tx.query(sql`
    select id, code, name, input_location_id as "inputLocationId", output_location_id as "outputLocationId", operations
    from production.station order by code
  `);
  return z.array(StationRow).parse(rows);
}

export async function selectCutRun(tx: WorkspaceTx, cuttingJobId: string): Promise<string | undefined> {
  const rows = await tx.query(sql`select id from production.run where operation = 'cut' and cutting_job_id = ${cuttingJobId}`);
  return rows[0] && IdRow.parse(rows[0]).id;
}

export async function selectFoldRun(tx: WorkspaceTx, partGroupId: string): Promise<string | undefined> {
  const rows = await tx.query(sql`select id from production.run where operation = 'fold' and source_part_group_id = ${partGroupId}`);
  return rows[0] && IdRow.parse(rows[0]).id;
}

export async function insertRun(
  tx: WorkspaceTx,
  run: { cuttingJobId: string; inputLocationId: string; outputLocationId: string; sourcePartGroupId?: string } & (
    | { operation: z.infer<typeof Operation>; stationId: string }
    | { operation: 'split' }
  ),
): Promise<string> {
  // A cut or fold happens at a station; a split, where the parts lie, at none.
  const stationId = run.operation === 'split' ? null : run.stationId;
  const rows = await tx.query(sql`
    insert into production.run (operation, cutting_job_id, station_id, input_location_id, output_location_id, source_part_group_id)
    values (${run.operation}, ${run.cuttingJobId}, ${stationId}, ${run.inputLocationId}, ${run.outputLocationId},
            ${run.sourcePartGroupId ?? null})
    returning id
  `);
  return IdRow.parse(rows[0]).id;
}

export async function insertReport(
  tx: WorkspaceTx,
  report: { runId: string; consumeTxnId: string; produceTxnId: string; scrapTxnId?: string } & (
    | { operation: 'cut'; lotId: string; sheetsConsumed: number }
    | { operation: 'fold' }
  ),
): Promise<string> {
  // A cut names the lot and sheets it consumed; a fold consumes parts, so has neither.
  const [lotId, sheetsConsumed] = report.operation === 'cut' ? [report.lotId, report.sheetsConsumed] : [null, null];
  const rows = await tx.query(sql`
    insert into production.production_report (run_id, lot_id, sheets_consumed, consume_txn_id, produce_txn_id, scrap_txn_id)
    values (${report.runId}, ${lotId}, ${sheetsConsumed}, ${report.consumeTxnId}, ${report.produceTxnId},
            ${report.scrapTxnId ?? null})
    returning id
  `);
  return IdRow.parse(rows[0]).id;
}

export async function insertPartGroup(
  tx: WorkspaceTx,
  group: { runId: string; workOrderId: string; orderItemId: string; state: PartGroupState; stockItemId: string; pieces: number; surplus?: boolean },
): Promise<string> {
  const rows = await tx.query(sql`
    insert into production.part_group (run_id, work_order_id, order_item_id, state, stock_item_id, pieces, surplus)
    values (${group.runId}, ${group.workOrderId}, ${group.orderItemId}, ${group.state}, ${group.stockItemId}, ${group.pieces},
            ${group.surplus ?? false})
    returning id
  `);
  return IdRow.parse(rows[0]).id;
}

export async function insertScrap(
  tx: WorkspaceTx,
  scrap: { runId: string; stockItemId: string; geometry: readonly { widthMm: number; lengthMm: number }[] },
): Promise<string> {
  const rows = await tx.query(sql`
    insert into production.scrap (run_id, stock_item_id, strips, geometry)
    values (${scrap.runId}, ${scrap.stockItemId}, ${scrap.geometry.length}, ${json(scrap.geometry)}::jsonb)
    returning id
  `);
  return IdRow.parse(rows[0]).id;
}

/** Links a part group to what it was made from: the lot a cut consumed, or the part group a fold took or a split divided. */
export async function insertLineage(
  tx: WorkspaceTx,
  link: { partGroupId: string; source: { kind: 'lot' | 'part_group'; id: string }; cuttingJobId: string; layoutCandidateId: string },
): Promise<void> {
  await tx.query(sql`
    insert into production.lineage_link (part_group_id, source_kind, source_id, cutting_job_id, layout_candidate_id)
    values (${link.partGroupId}, ${link.source.kind}, ${link.source.id}, ${link.cuttingJobId}, ${link.layoutCandidateId})
  `);
}

const PartGroupRow = z.object({
  id: z.uuid(),
  runId: z.uuid(),
  workOrderId: z.uuid(),
  orderItemId: z.uuid(),
  state: z.enum(['cut', 'folded']),
  stockItemId: z.uuid(),
  pieces: z.number().int().positive(),
  surplus: z.boolean(),
  /** Divided by a split into new groups; its pieces are theirs now. */
  split: z.boolean(),
  cuttingJobId: z.uuid(),
  layoutCandidateId: z.uuid(),
});
export type PartGroup = z.infer<typeof PartGroupRow>;
export type PartGroupState = PartGroup['state'];

/**
 * A part group, with the cutting job its run worked for and the layout its parts were cut by. Every
 * lineage link of one group names the same layout, so any one of them gives it.
 */
export async function selectPartGroup(tx: WorkspaceTx, id: string): Promise<PartGroup | undefined> {
  const rows = await tx.query(sql`
    select g.id, g.run_id as "runId", g.work_order_id as "workOrderId", g.order_item_id as "orderItemId", g.state,
           g.stock_item_id as "stockItemId", g.pieces, g.surplus,
           exists (select 1 from production.run s
                   where s.workspace_id = g.workspace_id and s.operation = 'split' and s.source_part_group_id = g.id) as split,
           r.cutting_job_id as "cuttingJobId",
           (select min(l.layout_candidate_id::text) from production.lineage_link l
            where l.workspace_id = g.workspace_id and l.part_group_id = g.id) as "layoutCandidateId"
    from production.part_group g
    join production.run r on r.workspace_id = g.workspace_id and r.id = g.run_id
    where g.id = ${id}
  `);
  return rows[0] && PartGroupRow.parse(rows[0]);
}


const TracedGroupRow = z.object({
  partGroupId: z.uuid(),
  orderItemId: z.uuid(),
  workOrderId: z.uuid(),
  state: z.enum(['cut', 'folded']),
  pieces: z.number().int().positive(),
  surplus: z.boolean(),
  disposition: z.enum(['general_stock']).nullable().transform((value) => value ?? undefined),
  stockItemId: z.uuid(),
  runId: z.uuid(),
  operation: z.enum(['cut', 'fold', 'split']),
  reportedAt: Timestamp,
  madeFrom: z.uuid().nullable().transform((value) => value ?? undefined),
});
export type TracedGroup = z.infer<typeof TracedGroupRow>;

/** Every part group of these order items, oldest run first (within a split, the surplus last), with the run that made it and its source group. */
export async function selectGroupsOfItems(tx: WorkspaceTx, orderItemIds: readonly string[]): Promise<TracedGroup[]> {
  const rows = await tx.query(sql`
    select g.id as "partGroupId", g.order_item_id as "orderItemId", g.work_order_id as "workOrderId", g.state, g.pieces,
           g.surplus, d.disposition, g.stock_item_id as "stockItemId", r.id as "runId", r.operation, r.created_at as "reportedAt",
           r.source_part_group_id as "madeFrom"
    from production.part_group g
    join production.run r on r.workspace_id = g.workspace_id and r.id = g.run_id
    left join production.surplus_disposition d on d.workspace_id = g.workspace_id and d.part_group_id = g.id
    where g.order_item_id = any(${orderItemIds}::uuid[])
    order by r.created_at, g.surplus, g.created_at, g.id
  `);
  return z.array(TracedGroupRow).parse(rows);
}

const CutSourceRow = z.object({
  partGroupId: z.uuid(),
  lotId: z.uuid(),
  cuttingJobId: z.uuid(),
  layoutCandidateId: z.uuid(),
  runId: z.uuid(),
  sheetsConsumed: z.number().int().positive(),
});
export type CutSource = z.infer<typeof CutSourceRow>;

/** The lot each of these cut part groups was cut from, with the run's job, layout and sheets consumed. */
export async function selectCutSources(tx: WorkspaceTx, partGroupIds: readonly string[]): Promise<CutSource[]> {
  const rows = await tx.query(sql`
    select l.part_group_id as "partGroupId", l.source_id as "lotId", l.cutting_job_id as "cuttingJobId",
           l.layout_candidate_id as "layoutCandidateId", g.run_id as "runId", p.sheets_consumed as "sheetsConsumed"
    from production.lineage_link l
    join production.part_group g on g.workspace_id = l.workspace_id and g.id = l.part_group_id
    join production.production_report p on p.workspace_id = g.workspace_id and p.run_id = g.run_id
    where l.source_kind = 'lot' and l.part_group_id = any(${partGroupIds}::uuid[])
    order by g.created_at, g.run_id, l.source_id
  `);
  return z.array(CutSourceRow).parse(rows);
}

/**
 * A work order's cut part groups that are still work in progress: not folded, not divided by a split,
 * and not surplus. Oldest first.
 */
export async function selectUnfoldedGroups(tx: WorkspaceTx, workOrderId: string): Promise<string[]> {
  const rows = await tx.query(sql`
    select g.id
    from production.part_group g
    where g.work_order_id = ${workOrderId} and g.state = 'cut' and not g.surplus
      and not exists (select 1 from production.run r
                      where r.workspace_id = g.workspace_id and r.operation in ('fold', 'split') and r.source_part_group_id = g.id)
    order by g.created_at, g.id
  `);
  return z.array(IdRow).parse(rows).map((row) => row.id);
}

const DispositionRow = z.object({
  partGroupId: z.uuid(),
  disposition: z.enum(['general_stock']),
  decidedAt: Timestamp,
});
export type Disposition = z.infer<typeof DispositionRow>;

/** Records a surplus group's disposition and the planner who decided it (#183), once; false when it already has one. */
export async function insertDisposition(
  tx: WorkspaceTx,
  partGroupId: string,
  disposition: Disposition['disposition'],
  by: Actor & { role: 'planner' },
): Promise<boolean> {
  const rows = await tx.query(sql`
    insert into production.surplus_disposition (part_group_id, disposition, decided_by_role, decided_by_name, decided_by_user_id)
    values (${partGroupId}, ${disposition}, ${by.role}, ${by.name}, ${by.userId})
    on conflict do nothing
    returning part_group_id
  `);
  return rows.length > 0;
}

export async function selectDisposition(tx: WorkspaceTx, partGroupId: string): Promise<Disposition | undefined> {
  const rows = await tx.query(sql`
    select part_group_id as "partGroupId", disposition, decided_at as "decidedAt"
    from production.surplus_disposition where part_group_id = ${partGroupId}
  `);
  return rows[0] && DispositionRow.parse(rows[0]);
}

const SurplusGroupRow = z.object({
  partGroupId: z.uuid(),
  workOrderId: z.uuid(),
  orderItemId: z.uuid(),
  stockItemId: z.uuid(),
  pieces: z.number().int().positive(),
  madeFrom: z.uuid(),
  disposition: z.enum(['general_stock']).nullable().transform((value) => value ?? undefined),
  decidedAt: z.coerce.date().nullable().transform((date) => date?.toISOString()),
});
export type SurplusGroup = z.infer<typeof SurplusGroupRow>;

/** Every surplus part group, oldest first, with the planner's disposition once decided. */
export async function selectSurplusGroups(tx: WorkspaceTx): Promise<SurplusGroup[]> {
  const rows = await tx.query(sql`
    select g.id as "partGroupId", g.work_order_id as "workOrderId", g.order_item_id as "orderItemId",
           g.stock_item_id as "stockItemId", g.pieces, r.source_part_group_id as "madeFrom",
           d.disposition, d.decided_at as "decidedAt"
    from production.part_group g
    join production.run r on r.workspace_id = g.workspace_id and r.id = g.run_id
    left join production.surplus_disposition d on d.workspace_id = g.workspace_id and d.part_group_id = g.id
    where g.surplus
    order by g.created_at, g.id
  `);
  return z.array(SurplusGroupRow).parse(rows);
}

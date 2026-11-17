import { json, sql, type WorkspaceTx } from '@shearpath/platform';
import { Operation } from '@shearpath/contracts';
import { z } from 'zod';

// Production's SQL (ADR 0018): runs, reports, part groups, scrap and lineage links. Rows parsed
// with zod; workspace_id comes from the transaction's workspace.

const IdRow = z.object({ id: z.uuid() });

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
  run: { operation: z.infer<typeof Operation>; cuttingJobId: string; inputLocationId: string; outputLocationId: string; sourcePartGroupId?: string },
): Promise<string> {
  const rows = await tx.query(sql`
    insert into production.run (operation, cutting_job_id, input_location_id, output_location_id, source_part_group_id)
    values (${run.operation}, ${run.cuttingJobId}, ${run.inputLocationId}, ${run.outputLocationId}, ${run.sourcePartGroupId ?? null})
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
  group: { runId: string; workOrderId: string; orderItemId: string; state: PartGroupState; stockItemId: string; pieces: number },
): Promise<string> {
  const rows = await tx.query(sql`
    insert into production.part_group (run_id, work_order_id, order_item_id, state, stock_item_id, pieces)
    values (${group.runId}, ${group.workOrderId}, ${group.orderItemId}, ${group.state}, ${group.stockItemId}, ${group.pieces})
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

/** Links a part group to what it was made from: the lot a cut consumed, or the part group a fold took. */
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
           g.stock_item_id as "stockItemId", g.pieces, r.cutting_job_id as "cuttingJobId",
           (select min(l.layout_candidate_id::text) from production.lineage_link l
            where l.workspace_id = g.workspace_id and l.part_group_id = g.id) as "layoutCandidateId"
    from production.part_group g
    join production.run r on r.workspace_id = g.workspace_id and r.id = g.run_id
    where g.id = ${id}
  `);
  return rows[0] && PartGroupRow.parse(rows[0]);
}

import { json, sql, type WorkspaceTx } from '@shearpath/platform';
import { z } from 'zod';

// Production's SQL (ADR 0018): runs, reports, part groups, scrap and lineage links. Rows parsed
// with zod; workspace_id comes from the transaction's workspace.

const IdRow = z.object({ id: z.uuid() });

export async function selectCutRun(tx: WorkspaceTx, cuttingJobId: string): Promise<string | undefined> {
  const rows = await tx.query(sql`select id from production.run where operation = 'cut' and cutting_job_id = ${cuttingJobId}`);
  return rows[0] && IdRow.parse(rows[0]).id;
}

export async function insertRun(
  tx: WorkspaceTx,
  run: { cuttingJobId: string; inputLocationId: string; outputLocationId: string },
): Promise<string> {
  const rows = await tx.query(sql`
    insert into production.run (operation, cutting_job_id, input_location_id, output_location_id)
    values ('cut', ${run.cuttingJobId}, ${run.inputLocationId}, ${run.outputLocationId})
    returning id
  `);
  return IdRow.parse(rows[0]).id;
}

export async function insertReport(
  tx: WorkspaceTx,
  report: { runId: string; lotId: string; sheetsConsumed: number; consumeTxnId: string; produceTxnId: string; scrapTxnId?: string },
): Promise<string> {
  const rows = await tx.query(sql`
    insert into production.production_report (run_id, lot_id, sheets_consumed, consume_txn_id, produce_txn_id, scrap_txn_id)
    values (${report.runId}, ${report.lotId}, ${report.sheetsConsumed}, ${report.consumeTxnId}, ${report.produceTxnId},
            ${report.scrapTxnId ?? null})
    returning id
  `);
  return IdRow.parse(rows[0]).id;
}

export async function insertPartGroup(
  tx: WorkspaceTx,
  group: { runId: string; workOrderId: string; orderItemId: string; stockItemId: string; pieces: number },
): Promise<string> {
  const rows = await tx.query(sql`
    insert into production.part_group (run_id, work_order_id, order_item_id, state, stock_item_id, pieces)
    values (${group.runId}, ${group.workOrderId}, ${group.orderItemId}, 'cut', ${group.stockItemId}, ${group.pieces})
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

export async function insertLineageFromLot(
  tx: WorkspaceTx,
  link: { partGroupId: string; lotId: string; cuttingJobId: string; layoutCandidateId: string },
): Promise<void> {
  await tx.query(sql`
    insert into production.lineage_link (part_group_id, source_kind, source_id, cutting_job_id, layout_candidate_id)
    values (${link.partGroupId}, 'lot', ${link.lotId}, ${link.cuttingJobId}, ${link.layoutCandidateId})
  `);
}

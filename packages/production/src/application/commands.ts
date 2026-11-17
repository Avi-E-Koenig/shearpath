import { event } from '@shearpath/contracts';
import { getLot, getReservation } from '@shearpath/inventory';
import { getCuttingJob } from '@shearpath/planning';
import { DomainRefusal, recordEvent, type WorkspaceTx } from '@shearpath/platform';
import { balances, createStockItem, findLocation, findTransfer, type LocationType, post } from '@shearpath/stock-ledger';
import { cutReportMismatches, type CutPlan } from '../domain/cut-report.ts';
import {
  insertLineageFromLot,
  insertPartGroup,
  insertReport,
  insertRun,
  insertScrap,
  selectCutRun,
} from '../infrastructure/production-sql.ts';

// Production's commands. Each runs inside the caller's unit of work (ADR 0011). Cutting jobs and
// lots are read through Planning's and Inventory's published APIs; every quantity moves through the
// Stock Ledger's post, in the same transaction as the rows that explain it.

export interface ReportCut {
  readonly cuttingJobId: string;
  /** The guillotine's input, where the issued sheets were received. */
  readonly inputLocationId: string;
  /** The guillotine's output, where the cut parts are put. */
  readonly outputLocationId: string;
  /** Where scrap goes straight, with no transfer to confirm; checked only when the layout leaves scrap. */
  readonly scrapLocationId: string;
  readonly sheetsConsumed: number;
  readonly parts: readonly { readonly workOrderId: string; readonly quantity: number }[];
  readonly scrapStrips: number;
}

export interface CutReported {
  readonly runId: string;
  readonly reportId: string;
  /** Each part group with its ledger item, which later transfers move. */
  readonly partGroups: { partGroupId: string; workOrderId: string; orderItemId: string; stockItemId: string; pieces: number }[];
  readonly scrapStrips: number;
}

const refuse = (status: number, code: string, detail: string): never => {
  throw new DomainRefusal({ status, code, detail });
};

async function locationOf(tx: WorkspaceTx, id: string, type: LocationType, role: string) {
  const location = (await findLocation(tx, id)) ?? refuse(404, 'location-not-found', `no such location for the ${role}`);
  if (location.type !== type) refuse(422, 'wrong-location-type', `the ${role} must be a ${type} location, not ${location.code} (${location.type})`);
  return location;
}

/**
 * Demo step 5: the operator reports a cutting job's cut. In one unit of work the job's sheets are
 * consumed at the station's input, once; each work order's parts become a part group at its output;
 * the layout's offcuts go straight to scrap, counted in strips with their sizes; and each part group
 * is linked to the lot, job and layout it came from. Release A takes only a cut that went as planned.
 */
export async function reportCut(tx: WorkspaceTx, command: ReportCut): Promise<CutReported> {
  const job = await getCuttingJob(tx, command.cuttingJobId);
  const reservationId =
    job.reservation.status === 'reserved'
      ? job.reservation.reservationId
      : refuse(409, 'cutting-job-not-reserved', 'the cutting job has no reserved sheets to cut yet');
  if (await selectCutRun(tx, job.id)) refuse(409, 'cutting-job-already-cut', 'the cut of this cutting job was already reported');
  const candidate = job.candidates.find((found) => found.id === job.releasedCandidateId)!;
  const plan: CutPlan = {
    sheets: candidate.layout.sheets.length,
    workOrders: job.workOrders.map(({ workOrderId, quantity }) => ({ workOrderId, quantity })),
    scrapStrips: candidate.layout.sheets.flatMap((sheet) => sheet.waste.map(({ widthMm, lengthMm }) => ({ widthMm, lengthMm }))),
  };
  const mismatches = cutReportMismatches(plan, command);
  if (mismatches.length > 0) {
    refuse(422, 'report-does-not-match-plan', `the report differs from the released layout: ${mismatches.join('; ')}`);
  }

  const input = await locationOf(tx, command.inputLocationId, 'station_input', 'input');
  const output = await locationOf(tx, command.outputLocationId, 'station_output', 'output');
  const scrapBin = plan.scrapStrips.length > 0 ? await locationOf(tx, command.scrapLocationId, 'scrap', 'scrap') : undefined;

  // The sheets cut are this job's own: its reservation was issued, and the transfer that took them
  // arrived whole at this station's input. Another job's sheets at the same station don't count.
  const reservation = (await getReservation(tx, reservationId))!;
  if (reservation.state !== 'issued' || !reservation.transferId) {
    refuse(409, 'sheets-not-issued', `the cutting job's reservation is ${reservation.state}, not issued to the station`);
  }
  const transfer = (await findTransfer(tx, reservation.transferId!))!;
  if (transfer.toLocationId !== input.id) refuse(422, 'wrong-station', `the job's sheets were sent to another location, not ${input.code}`);
  if (transfer.state !== 'arrived') {
    refuse(409, 'sheets-not-at-station', `the job's sheets have not all arrived at ${input.code}: ${transfer.receivedQuantity} of ${transfer.quantity}`);
  }
  const lot = (await getLot(tx, job.lotId))!;
  const atStation = (await balances(tx, { itemId: lot.stockItemId })).find((balance) => balance.locationId === input.id)?.quantity ?? 0;
  if (atStation < plan.sheets) {
    refuse(409, 'sheets-not-at-station', `${plan.sheets} sheets are to be cut, but ${atStation} have arrived at ${input.code}`);
  }

  const runId = await insertRun(tx, { cuttingJobId: job.id, inputLocationId: input.id, outputLocationId: output.id });
  const consumeTxnId = await post(tx, 'consume', [{ itemId: lot.stockItemId, locationId: input.id, quantity: -plan.sheets }]);

  const groups = [];
  for (const workOrder of job.workOrders) {
    groups.push({ ...workOrder, stockItemId: await createStockItem(tx, 'pieces', 'production') });
  }
  const produceTxnId = await post(
    tx,
    'produce',
    groups.map((group) => ({ itemId: group.stockItemId, locationId: output.id, quantity: group.quantity })),
  );
  let scrapTxnId: string | undefined;
  if (plan.scrapStrips.length > 0) {
    const stockItemId = await createStockItem(tx, 'strips', 'production');
    scrapTxnId = await post(tx, 'scrap', [{ itemId: stockItemId, locationId: scrapBin!.id, quantity: plan.scrapStrips.length }]);
    await insertScrap(tx, { runId, stockItemId, geometry: plan.scrapStrips });
  }
  const reportId = await insertReport(tx, { runId, lotId: lot.id, sheetsConsumed: plan.sheets, consumeTxnId, produceTxnId, scrapTxnId });

  const partGroups = [];
  for (const group of groups) {
    const partGroupId = await insertPartGroup(tx, {
      runId,
      workOrderId: group.workOrderId,
      orderItemId: group.orderItemId,
      stockItemId: group.stockItemId,
      pieces: group.quantity,
    });
    await insertLineageFromLot(tx, { partGroupId, lotId: lot.id, cuttingJobId: job.id, layoutCandidateId: candidate.id });
    partGroups.push({
      partGroupId,
      workOrderId: group.workOrderId,
      orderItemId: group.orderItemId,
      stockItemId: group.stockItemId,
      pieces: group.quantity,
    });
  }
  await recordEvent(
    tx,
    event('ProductionReported', 1, {
      runId,
      operation: 'cut',
      cuttingJobId: job.id,
      lotId: lot.id,
      sheetsConsumed: plan.sheets,
      partGroups: partGroups.map(({ partGroupId, workOrderId, orderItemId, pieces }) => ({ partGroupId, workOrderId, orderItemId, pieces })),
      scrapStrips: plan.scrapStrips.length,
    }),
  );
  return { runId, reportId, partGroups, scrapStrips: plan.scrapStrips.length };
}

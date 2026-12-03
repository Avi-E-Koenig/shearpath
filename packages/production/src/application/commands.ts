import { event } from '@shearpath/contracts';
import { unresolvedTasksFor } from '@shearpath/coordination';
import { getLot, getReservation } from '@shearpath/inventory';
import { getCuttingJob } from '@shearpath/planning';
import { refuse, recordEvent, type WorkspaceTx } from '@shearpath/platform';
import { balances, createStockItem, findLocation, findTransfer, type LocationType, post } from '@shearpath/stock-ledger';
import { cutReportMismatches, type CutPlan } from '../domain/cut-report.ts';
import {
  insertLineage,
  insertPartGroup,
  insertReport,
  insertRun,
  insertScrap,
  selectCutRun,
  selectFoldRun,
  selectPartGroup,
  selectStation,
  type Station,
} from '../infrastructure/production-sql.ts';

// Production's commands. Each runs inside the caller's unit of work (ADR 0011). Cutting jobs and
// lots are read through Planning's and Inventory's published APIs; every quantity moves through the
// Stock Ledger's post, in the same transaction as the rows that explain it.

export interface ReportCut {
  readonly cuttingJobId: string;
  /** The station that cut: the issued sheets were received at its input, and the cut parts are put at its output. */
  readonly stationId: string;
  /** Where scrap goes straight, with no transfer to confirm; checked only when the layout leaves scrap. */
  readonly scrapLocationId: string;
  readonly sheetsConsumed: number;
  readonly parts: readonly { readonly workOrderId: string; readonly quantity: number }[];
  readonly scrapStrips: number;
}

export interface CutReported {
  readonly operation: 'cut';
  readonly runId: string;
  readonly reportId: string;
  /** Each part group with its ledger item, which later transfers move. */
  readonly partGroups: { partGroupId: string; workOrderId: string; orderItemId: string; stockItemId: string; pieces: number }[];
  readonly scrapStrips: number;
}


export async function locationOf(tx: WorkspaceTx, id: string, type: LocationType, role: string) {
  const location = (await findLocation(tx, id)) ?? refuse(404, 'location-not-found', `no such location for the ${role}`);
  if (location.type !== type) refuse(422, 'wrong-location-type', `the ${role} must be a ${type} location, not ${location.code} (${location.type})`);
  return location;
}

/** The station a report names, if it performs the operation. Its locations have the right types: the database sees to it. */
async function stationFor(tx: WorkspaceTx, id: string, operation: Station['operations'][number]): Promise<Station> {
  const station = (await selectStation(tx, id)) ?? refuse(404, 'station-not-found', 'no such station');
  if (!station.operations.includes(operation)) {
    refuse(422, 'operation-not-at-station', `station ${station.code} doesn't perform ${operation}; it performs ${station.operations.join(', ')}`);
  }
  return station;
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

  const station = await stationFor(tx, command.stationId, 'cut');
  const scrapBin = plan.scrapStrips.length > 0 ? await locationOf(tx, command.scrapLocationId, 'scrap', 'scrap') : undefined;

  // The sheets cut are this job's own: its reservation was issued, and the transfer that took them
  // arrived whole at this station's input. Another job's sheets at the same station don't count.
  const reservation = (await getReservation(tx, reservationId))!;
  if (reservation.state !== 'issued' || !reservation.transferId) {
    refuse(409, 'sheets-not-issued', `the cutting job's reservation is ${reservation.state}, not issued to the station`);
  }
  const transfer = (await findTransfer(tx, reservation.transferId!))!;
  if (transfer.toLocationId !== station.inputLocationId) refuse(422, 'wrong-station', `the job's sheets were sent to another location, not ${station.code}'s input`);
  if (transfer.state !== 'arrived') {
    refuse(409, 'sheets-not-at-station', `the job's sheets have not all arrived at ${station.code}'s input: ${transfer.receivedQuantity} of ${transfer.quantity}`);
  }
  const lot = (await getLot(tx, job.lotId))!;
  const atStation = (await balances(tx, { itemId: lot.stockItemId })).find((balance) => balance.locationId === station.inputLocationId)?.quantity ?? 0;
  if (atStation < plan.sheets) {
    refuse(409, 'sheets-not-at-station', `${plan.sheets} sheets are to be cut, but ${atStation} have arrived at ${station.code}'s input`);
  }

  const runId = await insertRun(tx, {
    operation: 'cut',
    cuttingJobId: job.id,
    stationId: station.id,
    inputLocationId: station.inputLocationId,
    outputLocationId: station.outputLocationId,
  });
  const consumeTxnId = await post(tx, 'consume', [{ itemId: lot.stockItemId, locationId: station.inputLocationId, quantity: -plan.sheets }]);

  const groups = [];
  for (const workOrder of job.workOrders) {
    groups.push({ ...workOrder, stockItemId: await createStockItem(tx, 'pieces', 'production') });
  }
  const produceTxnId = await post(
    tx,
    'produce',
    groups.map((group) => ({ itemId: group.stockItemId, locationId: station.outputLocationId, quantity: group.quantity })),
  );
  let scrapTxnId: string | undefined;
  if (plan.scrapStrips.length > 0) {
    const stockItemId = await createStockItem(tx, 'strips', 'production');
    scrapTxnId = await post(tx, 'scrap', [{ itemId: stockItemId, locationId: scrapBin!.id, quantity: plan.scrapStrips.length }]);
    await insertScrap(tx, { runId, stockItemId, geometry: plan.scrapStrips });
  }
  const reportId = await insertReport(tx, { operation: 'cut', runId, lotId: lot.id, sheetsConsumed: plan.sheets, consumeTxnId, produceTxnId, scrapTxnId });

  const partGroups = [];
  for (const group of groups) {
    const partGroupId = await insertPartGroup(tx, {
      runId,
      workOrderId: group.workOrderId,
      orderItemId: group.orderItemId,
      state: 'cut',
      stockItemId: group.stockItemId,
      pieces: group.quantity,
    });
    await insertLineage(tx, { partGroupId, source: { kind: 'lot', id: lot.id }, cuttingJobId: job.id, layoutCandidateId: candidate.id });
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
    event('ProductionReported', 3, {
      runId,
      operation: 'cut',
      stationId: station.id,
      cuttingJobId: job.id,
      lotId: lot.id,
      sheetsConsumed: plan.sheets,
      partGroups: partGroups.map(({ partGroupId, workOrderId, orderItemId, pieces }) => ({ partGroupId, workOrderId, orderItemId, pieces })),
      scrapStrips: plan.scrapStrips.length,
    }),
  );
  return { operation: 'cut', runId, reportId, partGroups, scrapStrips: plan.scrapStrips.length };
}

export interface ReportFold {
  /** The cut part group to fold. */
  readonly partGroupId: string;
  /** The station that folded: the cut parts were received at its input, and the folded parts are put at its output. */
  readonly stationId: string;
  readonly quantity: number;
}

export interface FoldReported {
  readonly operation: 'fold';
  readonly runId: string;
  readonly reportId: string;
  readonly partGroup: { partGroupId: string; workOrderId: string; orderItemId: string; stockItemId: string; pieces: number };
}

/**
 * Demo step 6: the operator reports folding a cut part group. In one unit of work its pieces are
 * consumed at the folding station's input and a new, folded part group is produced at its output,
 * linked to the cut group it was made from. Only a work order whose route folds is folded, each cut
 * group once, and release A takes only a fold of the whole group. Surplus isn't folded, nor a group a
 * split divided, nor anything of a revised work order until the station acknowledged the revision.
 */
export async function reportFold(tx: WorkspaceTx, command: ReportFold): Promise<FoldReported> {
  const source = (await selectPartGroup(tx, command.partGroupId)) ?? refuse(404, 'part-group-not-found', 'no such part group');
  if (source.state !== 'cut') refuse(409, 'part-group-not-cut', `the part group is ${source.state}; only cut parts are folded`);
  if (source.split) refuse(409, 'part-group-split', "the part group was split by a work order revision; fold the group that continues");
  if (source.surplus) refuse(409, 'part-group-is-surplus', "surplus parts are held for the planner's decision, not folded");
  const unacknowledged = (await unresolvedTasksFor(tx, { type: 'work_order', id: source.workOrderId })).find(
    (task) => task.kind === 'revision-acknowledgment',
  );
  if (unacknowledged) {
    refuse(409, 'revision-not-acknowledged', "the work order was revised; the station acknowledges the changed instructions before folding more");
  }
  const job = await getCuttingJob(tx, source.cuttingJobId);
  const workOrder =
    job.workOrders.find((found) => found.workOrderId === source.workOrderId) ??
    refuse(409, 'work-order-not-current', "the part group's work order is no longer part of its cutting job");
  if (!workOrder.route.includes('fold')) {
    refuse(409, 'fold-not-in-route', `the work order's route is ${workOrder.route.join(' → ')}; it has no fold`);
  }
  if (await selectFoldRun(tx, source.id)) refuse(409, 'part-group-already-folded', 'the fold of this part group was already reported');
  if (command.quantity !== source.pieces) {
    refuse(422, 'report-does-not-match-plan', `${command.quantity} parts folded, the part group has ${source.pieces}`);
  }

  const station = await stationFor(tx, command.stationId, 'fold');
  const atStation = (await balances(tx, { itemId: source.stockItemId })).find((balance) => balance.locationId === station.inputLocationId)?.quantity ?? 0;
  if (atStation < source.pieces) {
    refuse(409, 'parts-not-at-station', `${source.pieces} parts are to be folded, but ${atStation} have arrived at ${station.code}'s input`);
  }

  const runId = await insertRun(tx, {
    operation: 'fold',
    cuttingJobId: job.id,
    stationId: station.id,
    inputLocationId: station.inputLocationId,
    outputLocationId: station.outputLocationId,
    sourcePartGroupId: source.id,
  });
  const consumeTxnId = await post(tx, 'consume', [{ itemId: source.stockItemId, locationId: station.inputLocationId, quantity: -source.pieces }]);
  const stockItemId = await createStockItem(tx, 'pieces', 'production');
  const produceTxnId = await post(tx, 'produce', [{ itemId: stockItemId, locationId: station.outputLocationId, quantity: source.pieces }]);
  const reportId = await insertReport(tx, { operation: 'fold', runId, consumeTxnId, produceTxnId });
  const partGroupId = await insertPartGroup(tx, {
    runId,
    workOrderId: source.workOrderId,
    orderItemId: source.orderItemId,
    state: 'folded',
    stockItemId,
    pieces: source.pieces,
  });
  await insertLineage(tx, {
    partGroupId,
    source: { kind: 'part_group', id: source.id },
    cuttingJobId: job.id,
    layoutCandidateId: source.layoutCandidateId,
  });
  const partGroup = { partGroupId, workOrderId: source.workOrderId, orderItemId: source.orderItemId, pieces: source.pieces };
  await recordEvent(
    tx,
    event('ProductionReported', 3, {
      runId,
      operation: 'fold',
      stationId: station.id,
      cuttingJobId: job.id,
      sourcePartGroupId: source.id,
      partGroups: [partGroup],
    }),
  );
  return { operation: 'fold', runId, reportId, partGroup: { ...partGroup, stockItemId } };
}

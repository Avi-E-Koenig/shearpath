import { psql, scratchDatabases } from '@shearpath/db';
import { getLot, issueAgainstReservation, recordIntake } from '@shearpath/inventory';
import { approveOrder, importOrders, listOrders } from '@shearpath/ordering';
import { createCuttingJob, createCuttingProfile, getCuttingJob, releaseCuttingJob, reserveForCuttingJob } from '@shearpath/planning';
import { type Database, DomainRefusal, inUnitOfWork, type WorkspaceTx } from '@shearpath/platform';
import { balances, createLocation, drift, type LocationType, post, receive, requestTransfer } from '@shearpath/stock-ledger';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { reportCut } from '../../src/index.ts';

const scratch = scratchDatabases();
afterAll(() => scratch.cleanUp());

let db: string;
let app: Database;
beforeAll(async () => {
  db = await scratch.migrated();
  app = await scratch.pool(db, 'shearpath_app');
});

const line = { material: 'aluminium', thickness: 2, unit: 'mm', rotationAllowed: true };
const orders = [
  { sourceOrderId: 'O-101', sourceRevision: '1', customer: 'Fictional Fabrication Ltd', items: [{ ...line, sourceLineId: 'O-101-1', width: 500, length: 500, quantity: 8 }] },
  { sourceOrderId: 'O-102', sourceRevision: '1', customer: 'Imaginary Interiors', items: [{ ...line, sourceLineId: 'O-102-1', width: 300, length: 500, quantity: 6 }] },
];
const plant: [string, LocationType][] = [
  ['rack-a1', 'warehouse'],
  ['in-transit', 'in_transit'],
  ['guillotine-in', 'station_input'],
  ['guillotine-out', 'station_output'],
  ['scrap', 'scrap'],
];

/** The Two-Order Guillotine Scenario through demo step 4: unless `issue`, the sheets stay reserved; unless `arrive`, in transit. */
async function setUp({ issue = true, arrive = true } = {}) {
  const workspace = await scratch.workspace(db);
  const run = <T>(work: (tx: WorkspaceTx) => Promise<T>) => inUnitOfWork(app, workspace, work);
  const at: Record<string, string> = {};
  for (const [code, type] of plant) at[code] = await run((tx) => createLocation(tx, { code, name: code, type }));
  const { lotId } = await run((tx) =>
    recordIntake(tx, { locationId: at['rack-a1']!, sheets: 10, material: 'aluminium', thicknessMm: 2, widthMm: 1000, lengthMm: 1500 }),
  );
  const { records } = await run((tx) => importOrders(tx, { sourceSystem: 'fictional-erp', transport: 'api', orders }));
  for (const record of records) await run((tx) => approveOrder(tx, { orderId: record.orderId! }));
  const [panels, blanks] = (await run((tx) => listOrders(tx))).map((order) => order.items[0]!.orderItemId) as [string, string];
  const { cuttingProfileRevisionId } = await run((tx) =>
    createCuttingProfile(tx, { name: 'Demo', kerfMm: 0, edgeTrimMm: 0, stages: 3, firstCut: 'any' }),
  );
  const { cuttingJobId, candidates } = await run((tx) =>
    createCuttingJob(tx, {
      cuttingProfileRevisionId,
      lotId,
      items: [
        { orderItemId: panels, route: 'cut-fold' },
        { orderItemId: blanks, route: 'cut' },
      ],
    }),
  );
  await run((tx) => releaseCuttingJob(tx, { cuttingJobId, candidateId: candidates[0]!.candidateId }));
  const reservation = await run((tx) => reserveForCuttingJob(tx, { cuttingJobId }));
  if (reservation.status !== 'reserved') throw new Error('the demo reservation was refused');
  const { stockItemId } = (await run((tx) => getLot(tx, lotId)))!;
  const { transferId } = await run((tx) =>
    requestTransfer(tx, { itemId: stockItemId, fromLocationId: at['rack-a1']!, toLocationId: at['guillotine-in']!, quantity: 2 }),
  );
  if (issue) await run((tx) => issueAgainstReservation(tx, { reservationId: reservation.reservationId, transferId }));
  if (issue && arrive) await run((tx) => receive(tx, { transferId, quantity: 2 }));
  const { workOrders } = await run((tx) => getCuttingJob(tx, cuttingJobId));
  const [panelOrder, blankOrder] = workOrders.map((workOrder) => workOrder.workOrderId) as [string, string];
  const report = {
    cuttingJobId,
    inputLocationId: at['guillotine-in']!,
    outputLocationId: at['guillotine-out']!,
    scrapLocationId: at.scrap!,
    sheetsConsumed: 2,
    parts: [
      { workOrderId: panelOrder, quantity: 8 },
      { workOrderId: blankOrder, quantity: 6 },
    ],
    scrapStrips: 1,
  };
  return { workspace, run, at, lotId, stockItemId, panels, blanks, panelOrder, blankOrder, report };
}

const refusalOf = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => (error instanceof DomainRefusal ? error.refusal.code : Promise.reject(error)),
  );
const query = async (statement: string) => (await psql(db, statement)).trim();

describe('demo step 5: the cut report', () => {
  it('consumes the 2 sheets once and puts 8 panels, 6 blanks and 1 strip where the balance table says', async () => {
    const { workspace, run, at, lotId, stockItemId, panels, blanks, panelOrder, blankOrder, report } = await setUp();
    const reported = await run((tx) => reportCut(tx, report));
    expect(reported).toMatchObject({
      partGroups: [
        { workOrderId: panelOrder, orderItemId: panels, pieces: 8 },
        { workOrderId: blankOrder, orderItemId: blanks, pieces: 6 },
      ],
      scrapStrips: 1,
    });

    // Balance table, after "5. Report cut": warehouse 8, guillotine in 0, guillotine out 8 A + 6 B, scrap 1, free 8.
    const where = Object.fromEntries(Object.entries(at).map(([code, id]) => [id, code]));
    const stock = (await run((tx) => balances(tx))).map((b) => `${where[b.locationId]}: ${b.quantity} ${b.unit}`).sort();
    expect(stock).toEqual(['guillotine-out: 6 pieces', 'guillotine-out: 8 pieces', 'rack-a1: 8 sheets', 'scrap: 1 strips'].sort());
    expect((await run((tx) => getLot(tx, lotId)))!.free).toBe(8);
    expect((await run((tx) => balances(tx, { itemId: stockItemId }))).map((b) => where[b.locationId])).toEqual(['rack-a1']);
    expect(await run((tx) => drift(tx))).toEqual([]);

    // Scrap is its own measure with its size; both part groups trace to the same lot, job and layout.
    expect(await query(`SELECT strips || ' ' || geometry::text FROM production.scrap WHERE workspace_id = '${workspace}'`)).toBe(
      '1 [{"widthMm": 1000, "lengthMm": 100}]',
    );
    expect(
      await query(`SELECT count(*) || ' ' || count(DISTINCT (source_id, cutting_job_id, layout_candidate_id)) FROM production.lineage_link WHERE workspace_id = '${workspace}' AND source_id = '${lotId}'`),
    ).toBe('2 1');
    expect(await query(`SELECT payload->>'sheetsConsumed' FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = 'ProductionReported'`)).toBe('2');
  });

  it('consumes the sheets once: a second report of the same cut is refused and moves nothing', async () => {
    const { run, report } = await setUp();
    await run((tx) => reportCut(tx, report));
    const before = await run((tx) => balances(tx));
    expect(await refusalOf(run((tx) => reportCut(tx, report)))).toBe('cutting-job-already-cut');
    expect(await run((tx) => balances(tx))).toEqual(before);
  });

  it('reports the cut once when two reports race', async () => {
    const { run, report } = await setUp();
    const outcomes = await Promise.all([refusalOf(run((tx) => reportCut(tx, report))), refusalOf(run((tx) => reportCut(tx, report)))]);
    expect(outcomes.sort()).toEqual(['cutting-job-already-cut', undefined].sort());
  });

  it('refuses a report that differs from the released layout, and moves nothing', async () => {
    const { run, report, panelOrder, blankOrder } = await setUp();
    const shortfall = { ...report, parts: [{ workOrderId: panelOrder, quantity: 7 }, { workOrderId: blankOrder, quantity: 6 }] };
    const before = await run((tx) => balances(tx));
    expect(await refusalOf(run((tx) => reportCut(tx, shortfall)))).toBe('report-does-not-match-plan');
    expect(await refusalOf(run((tx) => reportCut(tx, { ...report, scrapStrips: 0 })))).toBe('report-does-not-match-plan');
    expect(await run((tx) => balances(tx))).toEqual(before);
  });

  it('refuses a cut before the sheets have arrived at the station', async () => {
    const { run, report } = await setUp({ arrive: false });
    expect(await refusalOf(run((tx) => reportCut(tx, report)))).toBe('sheets-not-at-station');
  });

  it("cuts only the job's own issued sheets: other sheets of the lot at the station don't count", async () => {
    const { run, at, stockItemId, report } = await setUp({ issue: false });
    // Two other sheets of the same lot reach the guillotine, as another job's would.
    await run((tx) =>
      post(tx, 'transfer', [
        { itemId: stockItemId, locationId: at['rack-a1']!, quantity: -2 },
        { itemId: stockItemId, locationId: at['guillotine-in']!, quantity: 2 },
      ]),
    );
    const before = await run((tx) => balances(tx));
    expect(await refusalOf(run((tx) => reportCut(tx, report)))).toBe('sheets-not-issued');
    expect(await run((tx) => balances(tx))).toEqual(before);
  });

  it('refuses locations of the wrong kind, and an unknown cutting job', async () => {
    const { run, at, report } = await setUp();
    expect(await refusalOf(run((tx) => reportCut(tx, { ...report, inputLocationId: at['rack-a1']! })))).toBe('wrong-location-type');
    expect(await refusalOf(run((tx) => reportCut(tx, { ...report, scrapLocationId: at['guillotine-out']! })))).toBe('wrong-location-type');
    expect(await refusalOf(run((tx) => reportCut(tx, { ...report, cuttingJobId: crypto.randomUUID() })))).toBe('cutting-job-not-found');
  });
});

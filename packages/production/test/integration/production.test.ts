import { dbmate, psql, reverseMigration, scratchDatabases } from '@shearpath/db';
import { getLot, issueAgainstReservation, recordIntake } from '@shearpath/inventory';
import { acknowledgeTask, claimTask, getInbox, unresolvedTasksFor } from '@shearpath/coordination';
import { approveOrder, approveRevision, importOrders, listOrders, orderTimeline } from '@shearpath/ordering';
import { createCuttingJob, createCuttingProfile, getCuttingJob, plannedOrderItems, releaseCuttingJob, reserveForCuttingJob } from '@shearpath/planning';
import { event, demoActor } from '@shearpath/contracts';
import { type Database, DomainRefusal, inUnitOfWork, recordEvent, type WorkspaceTx } from '@shearpath/platform';
import { balances, createLocation, dispatch, drift, type LocationType, post, receive, requestTransfer } from '@shearpath/stock-ledger';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createStation,
  decideSurplus,
  listStations,
  listSurplusGroups,
  orderLineage,
  proposeWorkOrderRevision,
  releaseWorkOrderRevision,
  reportCut,
  reportFold,
} from '../../src/index.ts';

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
  ['folding-in', 'station_input'],
  ['folding-out', 'station_output'],
  ['finished-goods', 'finished_goods'],
];

/** The Two-Order Guillotine Scenario through demo step 4: unless `issue`, the sheets stay reserved; unless `arrive`, in transit. */
async function setUp({ issue = true, arrive = true } = {}) {
  const workspace = await scratch.workspace(db);
  const run = <T>(work: (tx: WorkspaceTx) => Promise<T>) => inUnitOfWork(app, workspace, work);
  const at: Record<string, string> = {};
  for (const [code, type] of plant) at[code] = await run((tx) => createLocation(tx, { code, name: code, type }));
  const station = async (code: string, operation: 'cut' | 'fold', input: string, output: string) =>
    (await run((tx) => createStation(tx, { code, name: code, inputLocationId: at[input]!, outputLocationId: at[output]!, operations: [operation] }))).stationId;
  const guillotine = await station('guillotine', 'cut', 'guillotine-in', 'guillotine-out');
  const folding = await station('folding', 'fold', 'folding-in', 'folding-out');
  /** Another station on locations of its own, which nothing was sent to. */
  const elsewhere = async (operation: 'cut' | 'fold') => {
    for (const type of ['station_input', 'station_output'] as const) {
      const code = `other-${operation}-${type.slice('station_'.length)}`;
      at[code] = await run((tx) => createLocation(tx, { code, name: code, type }));
    }
    return station(`other-${operation}`, operation, `other-${operation}-input`, `other-${operation}-output`);
  };
  const { lotId } = await run((tx) =>
    recordIntake(tx, { locationId: at['rack-a1']!, sheets: 10, material: 'aluminium', thicknessMm: 2, widthMm: 1000, lengthMm: 1500 }),
  );
  const { records } = await run((tx) => importOrders(tx, { sourceSystem: 'fictional-erp', transport: 'api', orders }, { plannedOrderItems }));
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
    stationId: guillotine,
    scrapLocationId: at.scrap!,
    sheetsConsumed: 2,
    parts: [
      { workOrderId: panelOrder, quantity: 8 },
      { workOrderId: blankOrder, quantity: 6 },
    ],
    scrapStrips: 1,
  };
  return { workspace, run, at, lotId, stockItemId, panels, blanks, panelOrder, blankOrder, report, guillotine, folding, elsewhere };
}

const refusalOf = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => (error instanceof DomainRefusal ? error.refusal.code : Promise.reject(error)),
  );
const query = async (statement: string) => (await psql(db, statement)).trim();

describe('stations (Station)', () => {
  /** A workspace with the plant's locations, and the guillotine's command on them. */
  async function plantOnly() {
    const workspace = await scratch.workspace(db);
    const run = <T>(work: (tx: WorkspaceTx) => Promise<T>) => inUnitOfWork(app, workspace, work);
    const at: Record<string, string> = {};
    for (const [code, type] of plant) at[code] = await run((tx) => createLocation(tx, { code, name: code, type }));
    const guillotine = {
      code: 'guillotine',
      name: 'Guillotine',
      inputLocationId: at['guillotine-in']!,
      outputLocationId: at['guillotine-out']!,
      operations: ['cut' as const],
    };
    /** A direct insert as the superuser, past the command's checks. */
    const insert = (code: string, input: string, output: string, operations = '{cut}') =>
      psql(
        db,
        `INSERT INTO production.station (workspace_id, code, name, input_location_id, output_location_id, operations)
         VALUES ('${workspace}', '${code}', '${code}', '${at[input]}', '${at[output]}', '${operations}')`,
      );
    return { run, at, guillotine, insert };
  }

  it('lists the stations by code, with their locations and operations, and hides them from another workspace', async () => {
    const { run, at, guillotine } = await plantOnly();
    const folding = { code: 'folding', name: 'Folding', inputLocationId: at['folding-in']!, outputLocationId: at['folding-out']!, operations: ['fold' as const] };
    const { stationId } = await run((tx) => createStation(tx, guillotine));
    const { stationId: foldingId } = await run((tx) => createStation(tx, folding));
    expect(await run((tx) => listStations(tx))).toEqual([
      { id: foldingId, ...folding },
      { id: stationId, ...guillotine },
    ]);

    const other = await plantOnly();
    expect(await other.run((tx) => listStations(tx))).toEqual([]);
    // The same codes are free in another workspace.
    await other.run((tx) => createStation(tx, other.guillotine));
    expect(await other.run((tx) => listStations(tx))).toHaveLength(1);
  });

  it('keeps the operations as a set, in one order, and refuses an empty one', async () => {
    const { run, guillotine } = await plantOnly();
    await expect(run((tx) => createStation(tx, { ...guillotine, operations: [] }))).rejects.toMatchObject({ constraint: 'station_operations_check' });
    await run((tx) => createStation(tx, { ...guillotine, operations: ['fold', 'cut', 'fold'] }));
    expect((await run((tx) => listStations(tx)))[0]!.operations).toEqual(['cut', 'fold']);
  });

  it('refuses an unknown location and one of the wrong type', async () => {
    const { run, at, guillotine } = await plantOnly();
    const refused = (change: Partial<typeof guillotine>) => refusalOf(run((tx) => createStation(tx, { ...guillotine, ...change })));
    expect(await refused({ inputLocationId: crypto.randomUUID() })).toBe('location-not-found');
    expect(await refused({ inputLocationId: at['guillotine-out']! })).toBe('wrong-location-type');
    expect(await refused({ outputLocationId: at['rack-a1']! })).toBe('wrong-location-type');
    expect(await run((tx) => listStations(tx))).toEqual([]);
  });

  it('has the database refuse a code or a location that another station has', async () => {
    const { run, at, guillotine } = await plantOnly();
    await run((tx) => createStation(tx, guillotine));
    const second = { ...guillotine, code: 'second', inputLocationId: at['folding-in']!, outputLocationId: at['folding-out']! };
    const create = (change: Partial<typeof guillotine>) => run((tx) => createStation(tx, { ...second, ...change }));
    const unique = (columns: string) => ({ code: '23505', constraint: `station_workspace_id_${columns}_key` });
    await expect(create({ code: 'guillotine' })).rejects.toMatchObject(unique('code'));
    await expect(create({ inputLocationId: at['guillotine-in']! })).rejects.toMatchObject(unique('input_location_id'));
    await expect(create({ outputLocationId: at['guillotine-out']! })).rejects.toMatchObject(unique('output_location_id'));
    await create({});
  });

  it('has the database itself refuse a wrong location type, one location as input and output, and a malformed set', async () => {
    const { run, insert } = await plantOnly();
    await expect(insert('wrong-input', 'rack-a1', 'guillotine-out')).rejects.toThrow(/violates foreign key constraint/);
    await expect(insert('wrong-output', 'guillotine-in', 'finished-goods')).rejects.toThrow(/violates foreign key constraint/);
    await expect(insert('same', 'guillotine-in', 'guillotine-in')).rejects.toThrow(/violates foreign key constraint/);
    // One station's input can't be another's output either.
    await insert('guillotine', 'guillotine-in', 'guillotine-out');
    await expect(insert('crossed', 'folding-in', 'guillotine-in')).rejects.toThrow(/violates foreign key constraint/);
    for (const operations of ['{}', '{fold,cut}', '{cut,cut}', '{weld}', '{NULL}']) {
      await expect(insert('folding', 'folding-in', 'folding-out', operations), operations).rejects.toThrow(/station_operations_check/);
    }
    expect(await run((tx) => listStations(tx))).toHaveLength(1);
  });
});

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

  it("refuses an unknown station, one that doesn't cut and one the sheets weren't sent to, and moves nothing", async () => {
    const { run, report, folding, elsewhere } = await setUp();
    const otherGuillotine = await elsewhere('cut');
    const before = await run((tx) => balances(tx));
    expect(await refusalOf(run((tx) => reportCut(tx, { ...report, stationId: crypto.randomUUID() })))).toBe('station-not-found');
    expect(await refusalOf(run((tx) => reportCut(tx, { ...report, stationId: folding })))).toBe('operation-not-at-station');
    expect(await refusalOf(run((tx) => reportCut(tx, { ...report, stationId: otherGuillotine })))).toBe('wrong-station');
    expect(await run((tx) => balances(tx))).toEqual(before);

    const other = await setUp();
    expect(await refusalOf(run((tx) => reportCut(tx, { ...report, stationId: other.guillotine })))).toBe('station-not-found'); // another workspace's
  });

  it('refuses a scrap location of the wrong kind, and an unknown cutting job', async () => {
    const { run, at, report } = await setUp();
    expect(await refusalOf(run((tx) => reportCut(tx, { ...report, scrapLocationId: at['guillotine-out']! })))).toBe('wrong-location-type');
    expect(await refusalOf(run((tx) => reportCut(tx, { ...report, cuttingJobId: crypto.randomUUID() })))).toBe('cutting-job-not-found');
  });
});

/** The cut reported, plus a move helper: request, dispatch and receive a whole transfer. */
async function afterCut() {
  const context = await setUp();
  const { run, at, report, folding } = context;
  const { partGroups } = await run((tx) => reportCut(tx, report));
  const [panels, blanks] = partGroups as [(typeof partGroups)[number], (typeof partGroups)[number]];
  const move = async (itemId: string, from: string, to: string, quantity: number) => {
    const { transferId } = await run((tx) => requestTransfer(tx, { itemId, fromLocationId: at[from]!, toLocationId: at[to]!, quantity }));
    await run((tx) => dispatch(tx, { transferId }));
    return {
      transferId,
      receive: () => run((tx) => receive(tx, { transferId, quantity })),
    };
  };
  /** Every non-zero balance as "location: quantity unit", the balance table's row. */
  const table = async () => {
    const where = Object.fromEntries(Object.entries(at).map(([code, id]) => [id, code]));
    return (await run((tx) => balances(tx))).map((b) => `${where[b.locationId]}: ${b.quantity} ${b.unit}`).sort();
  };
  const fold = { partGroupId: panels.partGroupId, stationId: folding, quantity: 8 };
  return { ...context, panels, blanks, move, table, fold };
}

describe('demo step 6: moving, folding and placing the parts', () => {
  it('folds the 8 panels into a folded part group and places both orders in finished goods, as the balance table says', async () => {
    const { workspace, run, lotId, panels, blanks, move, table, fold } = await afterCut();

    const toFolding = await move(panels.stockItemId, 'guillotine-out', 'folding-in', 8);
    expect(await table()).toEqual(['guillotine-out: 6 pieces', 'in-transit: 8 pieces', 'rack-a1: 8 sheets', 'scrap: 1 strips']);
    await toFolding.receive();
    expect(await table()).toEqual(['folding-in: 8 pieces', 'guillotine-out: 6 pieces', 'rack-a1: 8 sheets', 'scrap: 1 strips']);

    const folded = await run((tx) => reportFold(tx, fold));
    expect(folded.partGroup).toMatchObject({ workOrderId: panels.workOrderId, orderItemId: panels.orderItemId, pieces: 8 });
    expect(folded.partGroup.stockItemId).not.toBe(panels.stockItemId);
    expect(await table()).toEqual(['folding-out: 8 pieces', 'guillotine-out: 6 pieces', 'rack-a1: 8 sheets', 'scrap: 1 strips']);

    const panelsOut = await move(folded.partGroup.stockItemId, 'folding-out', 'finished-goods', 8);
    expect(await table()).toEqual(['guillotine-out: 6 pieces', 'in-transit: 8 pieces', 'rack-a1: 8 sheets', 'scrap: 1 strips']);
    await panelsOut.receive();
    const blanksOut = await move(blanks.stockItemId, 'guillotine-out', 'finished-goods', 6);
    expect(await table()).toEqual(['finished-goods: 8 pieces', 'in-transit: 6 pieces', 'rack-a1: 8 sheets', 'scrap: 1 strips']);
    await blanksOut.receive();
    expect(await table()).toEqual(['finished-goods: 6 pieces', 'finished-goods: 8 pieces', 'rack-a1: 8 sheets', 'scrap: 1 strips']);
    expect((await run((tx) => getLot(tx, lotId)))!.free).toBe(8);
    expect(await run((tx) => drift(tx))).toEqual([]);

    // The folded group traces to the cut group, which traces to the lot.
    expect(
      await query(`SELECT l.source_kind || ' ' || l.source_id FROM production.lineage_link l WHERE l.workspace_id = '${workspace}' AND l.part_group_id = '${folded.partGroup.partGroupId}'`),
    ).toBe(`part_group ${panels.partGroupId}`);
    expect(await query(`SELECT count(*) FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = 'ProductionReported' AND payload->>'operation' = 'fold'`)).toBe('1');
  });

  it("folds only a work order whose route folds, each cut group once, whole, and once it has arrived", async () => {
    const { run, panels, blanks, move, fold } = await afterCut();
    expect(await refusalOf(run((tx) => reportFold(tx, { ...fold, partGroupId: blanks.partGroupId, quantity: 6 })))).toBe('fold-not-in-route');
    expect(await refusalOf(run((tx) => reportFold(tx, fold)))).toBe('parts-not-at-station');
    await (await move(panels.stockItemId, 'guillotine-out', 'folding-in', 8)).receive();
    expect(await refusalOf(run((tx) => reportFold(tx, { ...fold, quantity: 7 })))).toBe('report-does-not-match-plan');
    expect(await refusalOf(run((tx) => reportFold(tx, { ...fold, partGroupId: crypto.randomUUID() })))).toBe('part-group-not-found');

    const { partGroup } = await run((tx) => reportFold(tx, fold));
    expect(await refusalOf(run((tx) => reportFold(tx, fold)))).toBe('part-group-already-folded');
    expect(await refusalOf(run((tx) => reportFold(tx, { ...fold, partGroupId: partGroup.partGroupId })))).toBe('part-group-not-cut');
  });

  it("refuses a fold at an unknown station, at the guillotine and at a station the parts haven't reached, and moves nothing", async () => {
    const { run, panels, move, fold, table, guillotine, elsewhere } = await afterCut();
    const otherFolding = await elsewhere('fold');
    await (await move(panels.stockItemId, 'guillotine-out', 'folding-in', 8)).receive();
    const before = await table();
    expect(await refusalOf(run((tx) => reportFold(tx, { ...fold, stationId: crypto.randomUUID() })))).toBe('station-not-found');
    expect(await refusalOf(run((tx) => reportFold(tx, { ...fold, stationId: guillotine })))).toBe('operation-not-at-station');
    expect(await refusalOf(run((tx) => reportFold(tx, { ...fold, stationId: otherFolding })))).toBe('parts-not-at-station');
    expect(await table()).toEqual(before);
  });

  it('folds a part group once when two reports race', async () => {
    const { run, panels, move, fold } = await afterCut();
    await (await move(panels.stockItemId, 'guillotine-out', 'folding-in', 8)).receive();
    const outcomes = await Promise.all([refusalOf(run((tx) => reportFold(tx, fold))), refusalOf(run((tx) => reportFold(tx, fold)))]);
    expect(outcomes.sort()).toEqual(['part-group-already-folded', undefined].sort());
  });
});

/** After the cut, the panels received at folding (or left or put elsewhere), and O-101 revision 2 (8 → 6) approved with its exception claimed. */
async function afterApprovedReduction({ claim = true, receive = true, partsAt = 'folding-in' } = {}) {
  const context = await afterCut();
  const { run, panels, move } = context;
  if (partsAt !== 'guillotine-out') {
    const moved = await move(panels.stockItemId, 'guillotine-out', partsAt, 8);
    if (receive) await moved.receive();
  }
  const revision2 = { ...orders[0]!, sourceRevision: '2', items: [{ ...orders[0]!.items[0]!, quantity: 6 }] };
  await run((tx) => importOrders(tx, { sourceSystem: 'fictional-erp', transport: 'api', orders: [revision2] }, { plannedOrderItems }));
  const orderId = (await run((tx) => listOrders(tx))).find((order) => order.sourceOrderId === 'O-101')!.id;
  const { taskId } = await run((tx) => approveRevision(tx, { orderId, revision: 2 }, { plannedOrderItems }));
  if (claim) await run((tx) => claimTask(tx, { taskId: taskId!, actor: demoActor('planner') }));
  return { ...context, orderId, exceptionId: taskId! };
}

describe('release B: a work order revision mid-production (Mid-Production Change Story)', () => {
  it('proposes 8 → 6, then splits the 8 at folding into 6 that continue and 2 held as surplus, as the balance table says', async () => {
    const { workspace, run, at, panels, table, fold, exceptionId, guillotine, folding } = await afterApprovedReduction();
    const proposal = await run((tx) => proposeWorkOrderRevision(tx, panels.orderItemId));
    expect(proposal).toMatchObject({
      workOrderId: panels.workOrderId,
      revision: 2,
      quantity: 6,
      previousQuantity: 8,
      split: { sourcePartGroupId: panels.partGroupId, locationId: at['folding-in'], locationCode: 'folding-in', pieces: 8, continuing: 6, surplus: 2 },
    });

    const released = await run((tx) => releaseWorkOrderRevision(tx, { orderItemId: panels.orderItemId, quantity: 6, actor: demoActor('planner') }));
    expect(released.split).toMatchObject({ continuing: { pieces: 6 }, surplus: { pieces: 2 } });
    // Nothing moved: the 8 at folding are now 6 and 2, each its own group.
    expect(await table()).toEqual(['folding-in: 2 pieces', 'folding-in: 6 pieces', 'guillotine-out: 6 pieces', 'rack-a1: 8 sheets', 'scrap: 1 strips']);
    expect(await run((tx) => drift(tx))).toEqual([]);
    expect(await query(`SELECT revision || ' ' || quantity FROM planning.work_order_revision WHERE workspace_id = '${workspace}' AND work_order_id = '${panels.workOrderId}' ORDER BY revision`)).toBe('1 8\n2 6');
    expect(await query(`SELECT count(*) FROM production.lineage_link WHERE workspace_id = '${workspace}' AND source_id = '${panels.partGroupId}'`)).toBe('2');
    expect(await query(`SELECT count(*) FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = 'WorkOrderRevisionReleased'`)).toBe('1');

    // The planner's exception is resolved; the station must acknowledge; the planner decides the surplus.
    const exception = (await run((tx) => getInbox(tx, { role: 'planner' }))).tasks;
    expect(exception.map((task) => task.kind)).toEqual(['surplus-decision']);
    expect(await query(`SELECT state FROM coordination.task WHERE workspace_id = '${workspace}' AND id = '${exceptionId}'`)).toBe('resolved');
    const { tasks } = await run((tx) => getInbox(tx, { role: 'operator', stationId: folding }));
    expect(tasks).toEqual([expect.objectContaining({ id: released.acknowledgmentTaskId, kind: 'revision-acknowledgment', stationId: folding })]);
    expect((await run((tx) => getInbox(tx, { role: 'operator', stationId: guillotine }))).tasks).toEqual([]);
    expect(await query(`SELECT payload->>'stationId' FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = 'TaskCreated' AND payload->>'kind' = 'revision-acknowledgment'`)).toBe(folding);
    expect(tasks[0]!.title).toContain('8 → 6');

    // Folding waits for the acknowledgment, then folds the 6 that continue; never the old group or the surplus.
    const continuing = { ...fold, partGroupId: released.split.continuing!.partGroupId, quantity: 6 };
    expect(await refusalOf(run((tx) => reportFold(tx, continuing)))).toBe('revision-not-acknowledged');
    const acknowledged = await run((tx) => acknowledgeTask(tx, { taskId: released.acknowledgmentTaskId, actor: demoActor('operator') }));
    expect(acknowledged).toMatchObject({ state: 'resolved', claimedBy: { role: 'operator', name: 'Sam' } });
    expect(await run((tx) => acknowledgeTask(tx, { taskId: released.acknowledgmentTaskId, actor: demoActor('operator') }))).toMatchObject({ state: 'resolved' });
    expect(await refusalOf(run((tx) => reportFold(tx, fold)))).toBe('part-group-split');
    expect(await refusalOf(run((tx) => reportFold(tx, { ...fold, partGroupId: released.split.surplus.partGroupId, quantity: 2 })))).toBe('part-group-is-surplus');
    await run((tx) => reportFold(tx, continuing));
    expect(await table()).toEqual(['folding-in: 2 pieces', 'folding-out: 6 pieces', 'guillotine-out: 6 pieces', 'rack-a1: 8 sheets', 'scrap: 1 strips']);

    // Lineage shows the split: 8 cut → 6 continuing (folded) and 2 surplus.
    const lineage = await run((tx) => orderLineage(tx, { sourceOrderId: 'O-101' }));
    expect(lineage.items[0]!.partGroups.map((group) => `${group.operation} ${group.state} ${group.pieces}${group.surplus ? ' surplus' : ''}`)).toEqual([
      'cut cut 8',
      'split cut 6',
      'split cut 2 surplus',
      'fold folded 6',
    ]);
  });

  it.each(['guillotine-out', 'rack-a1'])('names no station when the parts lie at %s: every operator sees the task, and folding waits for it', async (partsAt) => {
    const { workspace, run, panels, move, fold, guillotine, folding } = await afterApprovedReduction({ partsAt });
    const released = await run((tx) => releaseWorkOrderRevision(tx, { orderItemId: panels.orderItemId, quantity: 6, actor: demoActor('planner') }));
    expect(await query(`SELECT count(station_id) FROM coordination.task WHERE workspace_id = '${workspace}'`)).toBe('0');
    expect(await query(`SELECT count(*) FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = 'TaskCreated' AND payload ? 'stationId'`)).toBe('0');
    for (const stationId of [guillotine, folding]) {
      const { tasks } = await run((tx) => getInbox(tx, { role: 'operator', stationId }));
      expect(tasks.map((task) => [task.id, task.stationId])).toEqual([[released.acknowledgmentTaskId, undefined]]);
      expect(tasks[0]!.title).toContain(`At ${partsAt}, continue with 6`);
    }

    // Blocked where the parts lie, and still once they reach folding, until someone acknowledges.
    const continuing = released.split.continuing!;
    const report = { ...fold, partGroupId: continuing.partGroupId, quantity: 6 };
    expect(await refusalOf(run((tx) => reportFold(tx, report)))).toBe('revision-not-acknowledged');
    await (await move(continuing.stockItemId, partsAt, 'folding-in', 6)).receive();
    expect(await refusalOf(run((tx) => reportFold(tx, report)))).toBe('revision-not-acknowledged');
    await run((tx) => acknowledgeTask(tx, { taskId: released.acknowledgmentTaskId, actor: demoActor('operator') }));
    expect((await run((tx) => reportFold(tx, report))).partGroup.pieces).toBe(6);
  });

  it('refuses a revision it cannot take from unfolded work, or before the exception is claimed, and moves nothing', async () => {
    const unclaimed = await afterApprovedReduction({ claim: false });
    expect(await refusalOf(unclaimed.run((tx) => releaseWorkOrderRevision(tx, { orderItemId: unclaimed.panels.orderItemId, quantity: 6, actor: demoActor('planner') })))).toBe(
      'task-not-claimed',
    );
    expect(await refusalOf(unclaimed.run((tx) => releaseWorkOrderRevision(tx, { orderItemId: unclaimed.panels.orderItemId, quantity: 7, actor: demoActor('planner') })))).toBe(
      'quantity-not-proposed',
    );

    const inTransit = await afterApprovedReduction({ receive: false });
    expect(await refusalOf(inTransit.run((tx) => proposeWorkOrderRevision(tx, inTransit.panels.orderItemId)))).toBe('parts-not-in-one-place');

    const { run, panels, blanks, table } = await afterApprovedReduction();
    expect(await refusalOf(run((tx) => proposeWorkOrderRevision(tx, blanks.orderItemId)))).toBe('work-order-current');
    const before = await table();
    await run((tx) => releaseWorkOrderRevision(tx, { orderItemId: panels.orderItemId, quantity: 6, actor: demoActor('planner') }));
    expect(await refusalOf(run((tx) => proposeWorkOrderRevision(tx, panels.orderItemId)))).toBe('work-order-current');
    expect(await refusalOf(run((tx) => releaseWorkOrderRevision(tx, { orderItemId: panels.orderItemId, quantity: 6, actor: demoActor('planner') })))).toBe('work-order-current');
    expect((await table()).length).toBe(before.length + 1);
  });

  it('records the signed-in planner on the surplus decision, and lets another planner act on a task one claimed (#183, #199)', async () => {
    const { workspace, run, panels, exceptionId } = await afterApprovedReduction({ claim: false });
    const ada = { role: 'planner' as const, name: 'Ada Planner', userId: crypto.randomUUID() };
    const bo = { role: 'planner' as const, name: 'Bo Planner', userId: crypto.randomUUID() };
    // Ada claims; Bo, another planner, finishes: the claim records Ada and doesn't lock the task to her.
    await run((tx) => claimTask(tx, { taskId: exceptionId, actor: ada }));
    const released = await run((tx) => releaseWorkOrderRevision(tx, { orderItemId: panels.orderItemId, quantity: 6, actor: bo }));

    await run((tx) => claimTask(tx, { taskId: released.surplusTaskId, actor: ada }));
    await run((tx) => decideSurplus(tx, { partGroupId: released.split.surplus.partGroupId, disposition: 'general_stock', actor: bo }));
    // The decision names who decided.
    expect(await query(`SELECT decided_by_role || ' ' || decided_by_name || ' ' || decided_by_user_id FROM production.surplus_disposition WHERE workspace_id = '${workspace}'`)).toBe(
      `planner Bo Planner ${bo.userId}`,
    );
    expect(
      await query(`SELECT schema_version || ' ' || (payload->'decidedBy')::text FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = 'SurplusDecided'`),
    ).toBe(`2 {"name": "Bo Planner", "role": "planner", "userId": "${bo.userId}"}`);
    expect(await query(`SELECT string_agg(claimed_by_name || ' ' || state, ', ' ORDER BY created_at) FROM coordination.task WHERE workspace_id = '${workspace}' AND claimed_by_user_id IS NOT NULL`)).toBe(
      'Ada Planner resolved, Ada Planner resolved',
    );
  });

  it('keeps the 2 surplus panels as general stock: out of O-101, nothing moves, lineage intact', async () => {
    const { workspace, run, panels, table } = await afterApprovedReduction();
    const released = await run((tx) => releaseWorkOrderRevision(tx, { orderItemId: panels.orderItemId, quantity: 6, actor: demoActor('planner') }));
    const surplus = released.split.surplus.partGroupId;
    const keep = () => run((tx) => decideSurplus(tx, { partGroupId: surplus, disposition: 'general_stock', actor: demoActor('planner') }));
    expect(await refusalOf(keep())).toBe('task-not-claimed');
    expect((await run((tx) => listSurplusGroups(tx))).map((group) => group.disposition)).toEqual([undefined]);

    await run((tx) => claimTask(tx, { taskId: released.surplusTaskId, actor: demoActor('planner') }));
    const before = await table();
    const reports = await query(`SELECT count(*) FROM production.production_report WHERE workspace_id = '${workspace}'`);
    const decided = await keep();
    expect(decided).toMatchObject({ partGroupId: surplus, disposition: 'general_stock' });
    expect(await keep()).toEqual(decided);
    expect(await table()).toEqual(before);
    expect(await query(`SELECT count(*) FROM production.production_report WHERE workspace_id = '${workspace}'`)).toBe(reports);
    expect(await query(`SELECT state FROM coordination.task WHERE workspace_id = '${workspace}' AND id = '${released.surplusTaskId}'`)).toBe('resolved');
    expect(await query(`SELECT count(*) FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = 'SurplusDecided'`)).toBe('1');

    expect(await run((tx) => listSurplusGroups(tx))).toEqual([
      expect.objectContaining({
        partGroupId: surplus,
        pieces: 2,
        disposition: 'general_stock',
        madeFrom: panels.partGroupId,
        locations: [expect.objectContaining({ code: 'folding-in', quantity: 2 })],
      }),
    ]);
    // Still traced under O-101, the order it was made for, back to the cut and its lot.
    const lineage = await run((tx) => orderLineage(tx, { sourceOrderId: 'O-101' }));
    expect(lineage.items[0]!.partGroups.find((group) => group.partGroupId === surplus)).toMatchObject({
      surplus: true,
      disposition: 'general_stock',
      madeFrom: panels.partGroupId,
    });
    expect(lineage.items[0]!.cuts).toHaveLength(1);

    const continuing = released.split.continuing!.partGroupId;
    expect(await refusalOf(run((tx) => decideSurplus(tx, { partGroupId: continuing, disposition: 'general_stock', actor: demoActor('planner') })))).toBe('part-group-not-surplus');
    expect(await refusalOf(run((tx) => decideSurplus(tx, { partGroupId: crypto.randomUUID(), disposition: 'general_stock', actor: demoActor('planner') })))).toBe('part-group-not-found');
  });

  it('refuses once the panels are folded: finished work is not taken back', async () => {
    const { run, panels, fold, move } = await afterCut();
    await (await move(panels.stockItemId, 'guillotine-out', 'folding-in', 8)).receive();
    await run((tx) => reportFold(tx, fold));
    const revision2 = { ...orders[0]!, sourceRevision: '2', items: [{ ...orders[0]!.items[0]!, quantity: 6 }] };
    await run((tx) => importOrders(tx, { sourceSystem: 'fictional-erp', transport: 'api', orders: [revision2] }, { plannedOrderItems }));
    const orderId = (await run((tx) => listOrders(tx))).find((order) => order.sourceOrderId === 'O-101')!.id;
    await run((tx) => approveRevision(tx, { orderId, revision: 2 }, { plannedOrderItems }));
    expect(await refusalOf(run((tx) => proposeWorkOrderRevision(tx, panels.orderItemId)))).toBe('reduction-exceeds-unfolded-wip');
    expect((await run((tx) => unresolvedTasksFor(tx, { type: 'work_order', id: panels.workOrderId }))).length).toBe(0);
  });
});

describe('demo step 7: tracing an order back to its sheets (Lineage)', () => {
  it('traces O-101 from 8 folded panels in finished goods, through the cut panels, to the lot, job and layout', async () => {
    const { run, lotId, report, panels, move, fold } = await afterCut();
    await (await move(panels.stockItemId, 'guillotine-out', 'folding-in', 8)).receive();
    const { partGroup: folded } = await run((tx) => reportFold(tx, fold));
    await (await move(folded.stockItemId, 'folding-out', 'finished-goods', 8)).receive();

    const lineage = await run((tx) => orderLineage(tx, { sourceOrderId: 'O-101' }));
    expect(lineage.order).toMatchObject({ sourceOrderId: 'O-101', sourceSystem: 'fictional-erp', status: 'accepted' });
    expect(lineage.items).toHaveLength(1);
    const [item] = lineage.items;
    expect(item).toMatchObject({ orderItemId: panels.orderItemId, sourceLineId: 'O-101-1', quantity: 8 });
    expect(item!.partGroups).toEqual([
      expect.objectContaining({ partGroupId: panels.partGroupId, state: 'cut', operation: 'cut', pieces: 8, locations: [] }),
      expect.objectContaining({
        partGroupId: folded.partGroupId,
        state: 'folded',
        operation: 'fold',
        pieces: 8,
        madeFrom: panels.partGroupId,
        locations: [expect.objectContaining({ code: 'finished-goods', quantity: 8 })],
      }),
    ]);
    expect(item!.cuts).toEqual([
      {
        runId: expect.any(String),
        cuttingJobId: report.cuttingJobId,
        layoutCandidateId: expect.any(String),
        sheetsConsumed: 2,
        lot: { lotId, material: 'aluminium', thicknessMm: 2, widthMm: 1000, lengthMm: 1500 },
      },
    ]);
  });

  it('traces O-102 to the same lot and run, still at the guillotine output', async () => {
    const { run, blanks, report } = await afterCut();
    const lineage = await run((tx) => orderLineage(tx, { sourceOrderId: 'O-102' }));
    const [item] = lineage.items;
    expect(item!.partGroups).toEqual([
      expect.objectContaining({ partGroupId: blanks.partGroupId, state: 'cut', locations: [expect.objectContaining({ code: 'guillotine-out', quantity: 6 })] }),
    ]);
    expect(item!.cuts).toEqual([expect.objectContaining({ cuttingJobId: report.cuttingJobId, sheetsConsumed: 2 })]);
  });

  it('shows an order not yet produced with no part groups, and refuses an unknown or ambiguous order', async () => {
    const { run } = await setUp();
    expect((await run((tx) => orderLineage(tx, { sourceOrderId: 'O-101' }))).items[0]).toMatchObject({ partGroups: [], cuts: [] });
    expect(await refusalOf(run((tx) => orderLineage(tx, { sourceOrderId: 'O-999' })))).toBe('order-not-found');
    await run((tx) => importOrders(tx, { sourceSystem: 'other-erp', transport: 'api', orders: [orders[0]!] }, { plannedOrderItems }));
    expect(await refusalOf(run((tx) => orderLineage(tx, { sourceOrderId: 'O-101' })))).toBe('order-ambiguous');
    expect((await run((tx) => orderLineage(tx, { sourceOrderId: 'O-101', sourceSystem: 'other-erp' }))).order.sourceSystem).toBe('other-erp');
  });
});

describe('the station of a run (Run)', () => {
  it('is kept on the cut and the fold, with both locations, and in their events; a split has none', async () => {
    const { workspace, run, at, panels, fold, guillotine, folding } = await afterApprovedReduction();
    const released = await run((tx) => releaseWorkOrderRevision(tx, { orderItemId: panels.orderItemId, quantity: 6, actor: demoActor('planner') }));
    await run((tx) => acknowledgeTask(tx, { taskId: released.acknowledgmentTaskId, actor: demoActor('operator') }));
    await run((tx) => reportFold(tx, { ...fold, partGroupId: released.split.continuing!.partGroupId, quantity: 6 }));
    expect(
      (await query(`SELECT concat_ws(' ', operation, coalesce(station_id::text, 'none'), input_location_id, output_location_id) FROM production.run WHERE workspace_id = '${workspace}'`)).split('\n').sort(),
    ).toEqual([
      `cut ${guillotine} ${at['guillotine-in']} ${at['guillotine-out']}`,
      `fold ${folding} ${at['folding-in']} ${at['folding-out']}`,
      `split none ${at['folding-in']} ${at['folding-in']}`,
    ]);
    expect(
      (await query(`SELECT concat_ws(' ', schema_version, payload->>'operation', payload->>'stationId') FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = 'ProductionReported'`)).split('\n').sort(),
    ).toEqual([`3 cut ${guillotine}`, `3 fold ${folding}`]);
  });

  it('shows reports of every event version in the order timeline', async () => {
    const { run, report, panels, blanks } = await afterCut();
    const orderId = (await run((tx) => listOrders(tx))).find((order) => order.sourceOrderId === 'O-101')!.id;
    const group = { partGroupId: panels.partGroupId, workOrderId: panels.workOrderId, orderItemId: panels.orderItemId };
    const { cuttingJobId } = report;
    const runId = crypto.randomUUID();
    const lotId = crypto.randomUUID();
    await run((tx) =>
      recordEvent(tx, event('ProductionReported', 1, { runId, operation: 'cut', cuttingJobId, lotId, sheetsConsumed: 1, partGroups: [{ ...group, pieces: 3 }], scrapStrips: 0 })),
    );
    await run((tx) =>
      recordEvent(tx, event('ProductionReported', 2, { runId, operation: 'fold', cuttingJobId, sourcePartGroupId: blanks.partGroupId, partGroups: [{ ...group, pieces: 4 }] })),
    );
    const { entries } = await run((tx) => orderTimeline(tx, orderId));
    expect(entries.filter((entry) => entry.type === 'ProductionReported').map((entry) => entry.summary)).toEqual(['Cut 8 parts', 'Cut 3 parts', 'Folded 4 parts']);
  });

  // Last in the file: it reverses and reapplies a migration of the shared database.
  it('may be missing only on runs from before stations, which stay traceable', async () => {
    const { workspace, run, panels, move, fold } = await afterCut();
    await (await move(panels.stockItemId, 'guillotine-out', 'folding-in', 8)).receive();
    await run((tx) => reportFold(tx, fold));
    const trace = () => run((tx) => orderLineage(tx, { sourceOrderId: 'O-101' }));
    const before = await trace();

    // The runs lose their station, as if reported before the migration, which then applies over them.
    await reverseMigration(db, '20261203160000');
    await dbmate(db, ['up']);
    expect(await query(`SELECT count(*) || ' ' || count(station_id) FROM production.run WHERE workspace_id = '${workspace}'`)).toBe('2 0');
    expect(await trace()).toEqual(before);

    // New rows are checked, past the commands too.
    const copy = (operation: string, station: string) =>
      psql(
        db,
        `INSERT INTO production.run (workspace_id, operation, cutting_job_id, station_id, input_location_id, output_location_id, source_part_group_id)
         SELECT workspace_id, '${operation}', gen_random_uuid(), ${station}, input_location_id, output_location_id,
                ${operation === 'cut' ? 'NULL' : `'${panels.partGroupId}'`}
         FROM production.run WHERE workspace_id = '${workspace}' AND operation = 'cut'`,
      );
    await expect(copy('cut', 'NULL')).rejects.toThrow(/run_station_check/);
    await expect(copy('fold', 'NULL')).rejects.toThrow(/run_station_check/);
    await expect(copy('split', `(SELECT id FROM production.station WHERE workspace_id = '${workspace}' AND code = 'folding')`)).rejects.toThrow(/run_station_check/);
  });
});

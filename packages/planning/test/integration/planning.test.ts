import { psql, scratchDatabases } from '@shearpath/db';
import { cancelReservation, listLots, recordIntake, reserve } from '@shearpath/inventory';
import { approveOrder, importOrders, listOrders } from '@shearpath/ordering';
import { type Database, DomainRefusal, inUnitOfWork, type WorkspaceTx } from '@shearpath/platform';
import { createLocation } from '@shearpath/stock-ledger';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createCuttingJob,
  createCuttingProfile,
  getCuttingJob,
  listCuttingProfiles,
  releaseCuttingJob,
  reserveForCuttingJob,
  plannedOrderItems,
} from '../../src/index.ts';

const scratch = scratchDatabases();
afterAll(() => scratch.cleanUp());

let db: string;
let app: Database;
beforeAll(async () => {
  db = await scratch.migrated();
  app = await scratch.pool(db, 'shearpath_app');
});

// The Two-Order Guillotine Scenario up to demo step 3: 10 sheets in the warehouse, O-101 and O-102
// imported, and the orders the test asks for approved.
const line = { material: 'aluminium', thickness: 2, unit: 'mm', rotationAllowed: true };
const orders = [
  { sourceOrderId: 'O-101', sourceRevision: '1', customer: 'Fictional Fabrication Ltd', items: [{ ...line, sourceLineId: 'O-101-1', width: 500, length: 500, quantity: 8 }] },
  { sourceOrderId: 'O-102', sourceRevision: '1', customer: 'Imaginary Interiors', items: [{ ...line, sourceLineId: 'O-102-1', width: 300, length: 500, quantity: 6 }] },
];
const demoProfile = { name: 'Demo: zero trim, zero kerf', kerfMm: 0, edgeTrimMm: 0, stages: 3, firstCut: 'any' as const };

async function setUp({ approve = ['O-101', 'O-102'], sheets = 10 } = {}) {
  const workspace = await scratch.workspace(db);
  const run = <T>(work: (tx: WorkspaceTx) => Promise<T>) => inUnitOfWork(app, workspace, work);
  const rack = await run((tx) => createLocation(tx, { code: 'rack-a1', name: 'Raw warehouse rack A1', type: 'warehouse' }));
  const { lotId } = await run((tx) =>
    recordIntake(tx, { locationId: rack, sheets, material: 'aluminium', thicknessMm: 2, widthMm: 1000, lengthMm: 1500 }),
  );
  const { records } = await run((tx) => importOrders(tx, { sourceSystem: 'fictional-erp', transport: 'api', orders }, { plannedOrderItems }));
  for (const record of records) {
    if (approve.includes(record.sourceOrderId!)) await run((tx) => approveOrder(tx, { orderId: record.orderId! }));
  }
  const [panels, blanks] = (await run((tx) => listOrders(tx))).map((order) => order.items[0]!.orderItemId) as [string, string];
  const { cuttingProfileRevisionId } = await run((tx) => createCuttingProfile(tx, demoProfile));
  const demoJob = {
    cuttingProfileRevisionId,
    lotId,
    items: [
      { orderItemId: panels, route: 'cut-fold' as const },
      { orderItemId: blanks, route: 'cut' as const },
    ],
  };
  return { workspace, run, lotId, panels, blanks, cuttingProfileRevisionId, demoJob };
}

const query = async (statement: string) => (await psql(db, statement)).trim();
const refusalOf = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => (error instanceof DomainRefusal ? error.refusal.code : Promise.reject(error)),
  );
const freeSheets = async (run: <T>(work: (tx: WorkspaceTx) => Promise<T>) => Promise<T>) => (await run((tx) => listLots(tx)))[0]!.free;

describe('cutting profiles (Cutting Profile)', () => {
  it('creates revision 1 of a profile and lists it', async () => {
    const { run, cuttingProfileRevisionId } = await setUp();
    expect(await run((tx) => listCuttingProfiles(tx))).toEqual([
      { id: cuttingProfileRevisionId, cuttingProfileId: expect.any(String), revision: 1, ...demoProfile },
    ]);
  });
});

describe('demo step 3: cutting job, layout, release and reservation', () => {
  it('creates the job with a released work order per item, and attaches the precomputed layout once it validates', async () => {
    const { workspace, run, panels, blanks, demoJob } = await setUp();
    const created = await run((tx) => createCuttingJob(tx, demoJob));
    expect(created.candidates).toEqual([{ candidateId: expect.any(String), source: 'precomputed', sheets: 2 }]);

    const job = await run((tx) => getCuttingJob(tx, created.cuttingJobId));
    expect(job).toMatchObject({
      id: created.cuttingJobId,
      status: 'draft',
      reservation: { status: 'not-requested' },
      workOrders: [
        { orderItemId: panels, quantity: 8, revision: 1, status: 'released', route: ['cut', 'fold'] },
        { orderItemId: blanks, quantity: 6, revision: 1, status: 'released', route: ['cut'] },
      ],
      candidates: [{ id: created.candidates[0]!.candidateId, source: 'precomputed', sheets: 2, solverCommit: '43e3071eb34a06451f9823452b581f77d537359e' }],
    });
    const placed = job.candidates[0]!.layout.sheets.map((sheet) => sheet.placements.map((p) => p.itemId).sort());
    expect(placed).toEqual([Array(6).fill(panels), [...Array(2).fill(panels), ...Array(6).fill(blanks)].sort()]);
    expect(await query(`SELECT string_agg(type, ', ' ORDER BY type) FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type IN ('CuttingJobCreated', 'LayoutCandidateReady')`)).toBe(
      'CuttingJobCreated, LayoutCandidateReady',
    );
  });

  it('releases the layout, then reserves its 2 sheets in a transaction of its own: 8 sheets stay free', async () => {
    const { workspace, run, lotId, demoJob } = await setUp();
    const { cuttingJobId, candidates } = await run((tx) => createCuttingJob(tx, demoJob));
    expect(await run((tx) => releaseCuttingJob(tx, { cuttingJobId, candidateId: candidates[0]!.candidateId }))).toEqual({
      status: 'released',
      sheets: 2,
    });
    expect(await freeSheets(run)).toBe(10);

    const reserved = await run((tx) => reserveForCuttingJob(tx, { cuttingJobId }));
    expect(reserved).toEqual({ status: 'reserved', reservationId: expect.any(String) });
    expect(await freeSheets(run)).toBe(8);
    expect((await run((tx) => getCuttingJob(tx, cuttingJobId))).reservation).toEqual(reserved);
    expect(await query(`SELECT payload->>'lotId' || ' ' || (payload->>'sheets') FROM platform.outbox_event WHERE workspace_id = '${workspace}' AND type = 'StockReserved'`)).toBe(
      `${lotId} 2`,
    );

    // Reserving again changes nothing: the job already holds its reservation.
    expect(await run((tx) => reserveForCuttingJob(tx, { cuttingJobId }))).toEqual(reserved);
    expect(await freeSheets(run)).toBe(8);
  });

  it('keeps the release when Inventory refuses the reservation: the job awaits one, and a retry reserves once stock is free', async () => {
    const { run, lotId, demoJob } = await setUp();
    const { cuttingJobId, candidates } = await run((tx) => createCuttingJob(tx, demoJob));
    await run((tx) => releaseCuttingJob(tx, { cuttingJobId, candidateId: candidates[0]!.candidateId }));
    // Another claim takes 9 of the 10 sheets between the release and the reservation.
    const { reservationId: other } = await run((tx) => reserve(tx, { lotId, sheets: 9, cuttingJobId: crypto.randomUUID() }));

    const refused = await run((tx) => reserveForCuttingJob(tx, { cuttingJobId }));
    expect(refused).toEqual({
      status: 'awaiting',
      refusal: { status: 409, code: 'insufficient-free-stock', detail: 'asked for 2 sheets, but only 1 is free' },
    });
    expect(await run((tx) => getCuttingJob(tx, cuttingJobId))).toMatchObject({ status: 'released', reservation: refused });

    await run((tx) => cancelReservation(tx, { reservationId: other }));
    expect(await run((tx) => reserveForCuttingJob(tx, { cuttingJobId }))).toEqual({ status: 'reserved', reservationId: expect.any(String) });
    expect(await freeSheets(run)).toBe(8);
  });

  it('refuses a job for an order not yet accepted, an item already planned, an unknown item, or a lot of other material', async () => {
    const { run, demoJob, panels } = await setUp({ approve: ['O-101'] });
    expect(await refusalOf(run((tx) => createCuttingJob(tx, demoJob)))).toBe('order-not-accepted');
    const panelsOnly = { ...demoJob, items: [{ orderItemId: panels, route: 'cut-fold' as const }] };
    await run((tx) => createCuttingJob(tx, panelsOnly));
    expect(await refusalOf(run((tx) => createCuttingJob(tx, panelsOnly)))).toBe('order-item-already-planned');
    expect(await refusalOf(run((tx) => createCuttingJob(tx, { ...demoJob, items: [{ orderItemId: crypto.randomUUID(), route: 'cut' }] })))).toBe(
      'order-item-not-found',
    );
    expect(await refusalOf(run((tx) => createCuttingJob(tx, { ...demoJob, lotId: crypto.randomUUID() })))).toBe('lot-not-found');
    const rack = (await run((tx) => listLots(tx)))[0]!.locationId;
    const { lotId: steel } = await run((tx) =>
      recordIntake(tx, { locationId: rack, sheets: 5, material: 'steel', thicknessMm: 2, widthMm: 1000, lengthMm: 1500 }),
    );
    expect(await refusalOf(run((tx) => createCuttingJob(tx, { ...demoJob, lotId: steel, items: [demoJob.items[0]!] })))).toBe(
      'material-mismatch',
    );
    expect(await refusalOf(run((tx) => createCuttingJob(tx, { ...demoJob, cuttingProfileRevisionId: crypto.randomUUID() })))).toBe(
      'cutting-profile-not-found',
    );
  });

  it('refuses the job when the demo layout fits its demand but not its lot: 1 free sheet for a 2-sheet layout', async () => {
    const { run, demoJob } = await setUp({ sheets: 1 });
    const outcome = await run((tx) => createCuttingJob(tx, demoJob)).catch((error: unknown) => error);
    expect(outcome).toBeInstanceOf(DomainRefusal);
    expect((outcome as DomainRefusal).refusal).toMatchObject({ status: 422, code: 'precomputed-layout-invalid', detail: expect.stringContaining('2 sheets used, 1 reserved') });
  });

  it('creates a job with no candidate when no precomputed layout fits it; it waits for a solve', async () => {
    const { run, demoJob, panels } = await setUp();
    const created = await run((tx) => createCuttingJob(tx, { ...demoJob, items: [{ orderItemId: panels, route: 'cut-fold' }] }));
    expect(created.candidates).toEqual([]);
  });

  it('refuses a second release, a candidate of another job, and reserving a job not released', async () => {
    const { run, demoJob } = await setUp();
    const job = await run((tx) => createCuttingJob(tx, demoJob));
    expect(await refusalOf(run((tx) => reserveForCuttingJob(tx, { cuttingJobId: job.cuttingJobId })))).toBe('cutting-job-not-released');
    expect(await refusalOf(run((tx) => releaseCuttingJob(tx, { cuttingJobId: job.cuttingJobId, candidateId: crypto.randomUUID() })))).toBe(
      'candidate-not-found',
    );
    await run((tx) => releaseCuttingJob(tx, { cuttingJobId: job.cuttingJobId, candidateId: job.candidates[0]!.candidateId }));
    expect(await refusalOf(run((tx) => releaseCuttingJob(tx, { cuttingJobId: job.cuttingJobId, candidateId: job.candidates[0]!.candidateId })))).toBe(
      'cutting-job-already-released',
    );
    expect(await refusalOf(run((tx) => getCuttingJob(tx, crypto.randomUUID())))).toBe('cutting-job-not-found');
  });

  it('plans an order item once when two jobs for it race', async () => {
    const { run, demoJob } = await setUp();
    const outcomes = await Promise.all([refusalOf(run((tx) => createCuttingJob(tx, demoJob))), refusalOf(run((tx) => createCuttingJob(tx, demoJob)))]);
    expect(outcomes.sort()).toEqual(['order-item-already-planned', undefined].sort());
  });
});

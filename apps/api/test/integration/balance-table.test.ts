import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { psql, scratchDatabases } from '@shearpath/db';
import { ACTING_ROLE_HEADER, type Role } from '@shearpath/contracts';
import type { Database } from '@shearpath/platform';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule, configureApp } from '../../src/app.module.ts';
import { AUTH_DATABASE, DATABASE } from '../../src/database.ts';
import { seedDemoPlant } from '../../src/seed/demo-plant.ts';
import { actingAgent } from './acting-agent.ts';

// The Two-Order Guillotine Scenario's balance table (vault/concepts/Two-Order Guillotine Scenario.md),
// the primary reconciliation test: after every command that touches the ledger, and after a resend
// of it, every location holds exactly what the table says. It drives the demo over REST only, in a
// scratch database of its own, so the demo workspace holds this scenario's stock and nothing else.

const scratch = scratchDatabases();
let app: INestApplication;
let pool: Database;
let db: string;

beforeAll(async () => {
  db = await scratch.migrated();
  pool = await scratch.pool(db, 'shearpath_app');
  const authPool = await scratch.pool(db, 'shearpath_auth');
  await seedDemoPlant(pool);
  const module = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(DATABASE).useValue(pool).overrideProvider(AUTH_DATABASE).useValue(authPool).compile();
  app = module.createNestApplication({ logger: false });
  configureApp(app);
  await app.init();
});

afterAll(async () => {
  await app?.close();
  await scratch.cleanUp();
});

/**
 * One row of the table: sheet and strip columns are counts; the others read like "8 A, 6 B", or '–'
 * when empty. Release B adds two piece counts across locations: surplus panels awaiting the
 * planner's decision, and panels kept as general stock (Output Variance).
 */
type Row = {
  warehouse: number;
  inTransit: string;
  guillotineIn: number;
  guillotineOut: string;
  foldingIn: string;
  foldingOut: string;
  finished: string;
  scrap: number;
  free: number;
  surplusPanels: number;
  generalStock: number;
};

type Balance = { itemId: string; locationId: string; unit: 'sheets' | 'pieces' | 'strips'; quantity: number };

describe('the Two-Order Guillotine Scenario balance table', () => {
  it('holds after every command that touches the ledger, and after every resend', async () => {
    const agent = actingAgent(app);
    await agent.get('/api/v1/session').expect(200);
    const locations = (await agent.get('/api/v1/ledger/locations').expect(200)).body as { id: string; code: string }[];
    const at = (code: string) => locations.find((location) => location.code === code)!.id;
    const stations = (await agent.get('/api/v1/production/stations').expect(200)).body as { id: string; code: string }[];
    const station = (code: string) => stations.find((found) => found.code === code)!.id;
    const codeOf = new Map(locations.map((location) => [location.id, location.code]));

    // Piece items get their letter when the cut, the split and the fold make them (S: surplus); any
    // other piece item is a stray.
    const letters = new Map<string, 'A' | 'B' | 'S'>();
    let lotId = '';

    const row = async (): Promise<Row> => {
      const balances = ((await agent.get('/api/v1/ledger/balances').expect(200)).body as Balance[]).filter((b) => b.quantity !== 0);
      const held = (code: string) => balances.filter((b) => codeOf.get(b.locationId) === code);
      const count = (code: string, unit: Balance['unit']) => {
        const here = held(code);
        const others = here.filter((b) => b.unit !== unit);
        if (others.length > 0) throw new Error(`${code} holds ${others.map((b) => `${b.quantity} ${b.unit}`).join(', ')}, not only ${unit}`);
        return here.reduce((sum, b) => sum + b.quantity, 0);
      };
      const listed = (code: string) => {
        const here = held(code).map((b) => {
          if (b.unit === 'sheets') return { key: '', text: `${b.quantity} sheets` };
          const letter = letters.get(b.itemId);
          if (b.unit !== 'pieces' || !letter) throw new Error(`${code} holds ${b.quantity} ${b.unit} of an item the scenario never made`);
          return { key: letter, text: `${b.quantity} ${letter}` };
        });
        if (here.length === 0) return '–';
        return here
          .sort((a, b) => a.key.localeCompare(b.key))
          .map((entry) => entry.text)
          .join(', ');
      };
      const lots = (await agent.get('/api/v1/inventory/lots').expect(200)).body as { id: string; free: number }[];
      const surplus = (await agent.get('/api/v1/production/surplus-groups').expect(200)).body as { pieces: number; disposition?: string }[];
      const pieces = (groups: typeof surplus) => groups.reduce((sum, group) => sum + group.pieces, 0);
      return {
        warehouse: count('rack-a1', 'sheets'),
        inTransit: listed('in-transit'),
        guillotineIn: count('guillotine-in', 'sheets'),
        guillotineOut: listed('guillotine-out'),
        foldingIn: listed('folding-in'),
        foldingOut: listed('folding-out'),
        finished: listed('finished-goods'),
        scrap: count('scrap', 'strips'),
        free: lots.find((lot) => lot.id === lotId)?.free ?? 0,
        surplusPanels: pieces(surplus.filter((group) => !group.disposition)),
        generalStock: pieces(surplus.filter((group) => group.disposition === 'general_stock')),
      };
    };

    const post = (path: string, key: string, body: object = {}, as?: Role) => () => {
      const sent = agent.post(`/api/v1${path}`).set('Idempotency-Key', key);
      return (as ? sent.set(ACTING_ROLE_HEADER, as) : sent).send(body);
    };
    /** Sends a command, checks the row, then resends it with the same key: the same answer and the same row. */
    const step = async <Body = unknown>(name: string, send: () => request.Test, expected: Row, onFirst?: (body: Body) => void): Promise<Body> => {
      const first = await send();
      expect(first.status, `${name}: ${JSON.stringify(first.body)}`).toBeLessThan(300);
      onFirst?.(first.body as Body);
      expect(await row(), name).toEqual(expected);
      const resent = await send();
      expect(resent.body, `${name}, resent`).toEqual(first.body);
      expect(await row(), `${name}, resent`).toEqual(expected);
      return first.body as Body;
    };
    const requestTransfer = async (itemId: string, from: string, to: string, quantity: number) =>
      (
        await post('/ledger/transfers', `request-${itemId}-${to}`, { itemId, fromLocationId: at(from), toLocationId: at(to), quantity })().expect(201)
      ).body.transferId as string;

    const empty = {
      inTransit: '–',
      guillotineIn: 0,
      guillotineOut: '–',
      foldingIn: '–',
      foldingOut: '–',
      finished: '–',
      scrap: 0,
      surplusPanels: 0,
      generalStock: 0,
    };

    // 1. Intake.
    const intake = { locationId: at('rack-a1'), sheets: 10, material: 'aluminium', thicknessMm: 2, widthMm: 1000, lengthMm: 1500 };
    const stocked = { ...empty, warehouse: 10, free: 10 };
    await step<{ lotId: string }>('1. Intake', post('/inventory/lots', 'intake', intake), stocked, (body) => (lotId = body.lotId));

    // 2. Import and approve O-101 and O-102, and 3. plan the cutting job: the ledger doesn't move.
    const order = (sourceOrderId: string, width: number, quantity: number) => ({
      sourceOrderId,
      sourceRevision: '1',
      customer: 'Fictional Fabrication Ltd',
      items: [{ sourceLineId: `${sourceOrderId}-1`, material: 'aluminium', thickness: 2, width, length: 500, unit: 'mm', quantity, rotationAllowed: true }],
    });
    const orders = [order('O-101', 500, 8), order('O-102', 300, 6)];
    const imported = await post('/ordering/imports', 'import', { sourceSystem: 'fictional-erp', orders })().expect(201);
    const orderIds = (imported.body.records as { orderId: string }[]).map((record) => record.orderId);
    for (const orderId of orderIds) await post(`/ordering/orders/${orderId}/approve`, `approve-${orderId}`)().expect(200);
    const listedOrders = (await agent.get('/api/v1/ordering/orders').expect(200)).body as { id: string; items: { orderItemId: string }[] }[];
    const [panels, blanks] = orderIds.map((orderId) => listedOrders.find((found) => found.id === orderId)!.items[0]!.orderItemId);
    const [profile] = (await agent.get('/api/v1/planning/cutting-profiles').expect(200)).body as { id: string }[];
    const items = [
      { orderItemId: panels, route: 'cut-fold' },
      { orderItemId: blanks, route: 'cut' },
    ];
    const job = await post('/planning/cutting-jobs', 'job', { cuttingProfileRevisionId: profile!.id, lotId, items })().expect(201);
    const cuttingJobId = job.body.cuttingJobId as string;
    expect(await row(), '2–3. Orders approved, job planned').toEqual(stocked);

    // 3. Releasing the job reserves 2 sheets.
    const release = post(`/planning/cutting-jobs/${cuttingJobId}/release`, 'release', { candidateId: job.body.candidates[0].candidateId });
    const released = await step<{ reservation: { reservationId: string } }>('3. Reserve 2', release, { ...stocked, free: 8 });

    // 4. Issue the reservation to the guillotine, and receive it.
    const lots = (await agent.get('/api/v1/inventory/lots').expect(200)).body as { id: string; stockItemId: string }[];
    const sheets = lots.find((found) => found.id === lotId)!.stockItemId;
    const toGuillotine = await requestTransfer(sheets, 'rack-a1', 'guillotine-in', 2);
    const issue = post(`/inventory/reservations/${released.reservation.reservationId}/issue`, 'issue', { transferId: toGuillotine });
    await step('4. Dispatch (issue)', issue, { ...empty, warehouse: 8, inTransit: '2 sheets', free: 8 });
    const receiveSheets = post(`/ledger/transfers/${toGuillotine}/receive`, 'receive-guillotine', { quantity: 2 });
    await step('4. Receive at guillotine', receiveSheets, { ...empty, warehouse: 8, guillotineIn: 2, free: 8 });

    // 5. One grouped run: 2 sheets in, 8 A and 6 B out, and 1 strip straight to scrap.
    const detail = (await agent.get(`/api/v1/planning/cutting-jobs/${cuttingJobId}`).expect(200)).body as { workOrders: { workOrderId: string }[] };
    const [panelOrder, blankOrder] = detail.workOrders;
    const cut = post('/production/reports', 'cut', {
      operation: 'cut',
      cuttingJobId,
      stationId: station('guillotine'),
      scrapLocationId: at('scrap'),
      sheetsConsumed: 2,
      parts: [
        { workOrderId: panelOrder!.workOrderId, quantity: 8 },
        { workOrderId: blankOrder!.workOrderId, quantity: 6 },
      ],
      scrapStrips: 1,
    });
    const afterCut = { ...empty, warehouse: 8, guillotineOut: '8 A, 6 B', scrap: 1, free: 8 };
    const reported = await step<{ partGroups: { partGroupId: string; stockItemId: string }[] }>('5. Report cut', cut, afterCut, (body) => {
      letters.set(body.partGroups[0]!.stockItemId, 'A').set(body.partGroups[1]!.stockItemId, 'B');
    });
    const [cutA, cutB] = reported.partGroups;

    // Release B, Mid-Production Change Story: the customer's system sends O-101 revision 2 (8 → 6).
    // It waits for approval and alerts the planner at once; the ledger doesn't move, and a resend
    // raises nothing new.
    const revision2 = { ...orders[0]!, sourceRevision: '2', items: [{ ...orders[0]!.items[0]!, quantity: 6 }] };
    const revised = await step<{ records: { outcome: string; revision?: number }[] }>(
      '5. Revised O-101 imported',
      post('/ordering/imports', 'import-revision-2', { sourceSystem: 'fictional-erp', orders: [revision2] }),
      afterCut,
    );
    expect(revised.records).toEqual([expect.objectContaining({ outcome: 'imported', revision: 2 })]);
    const inbox = (await agent.get('/api/v1/coordination/inbox').set(ACTING_ROLE_HEADER, 'planner').query({ role: 'planner' }).expect(200)).body as { alerts: { message: string }[] };
    expect(inbox.alerts.map((alert) => alert.message)).toEqual(['O-101 revision 2 awaits approval: 8 → 6, already in production']);

    // The order approver accepts it. O-101 is in production, so nothing is rewritten: the planner
    // gets an exception task, and Dana (the planner) claims it. The ledger doesn't move.
    const approvedRevision = await step<{ status: string; taskId: string }>(
      '5. Revision 2 approved',
      post(`/ordering/orders/${orderIds[0]}/revisions/2/approve`, 'approve-revision-2'),
      afterCut,
    );
    expect(approvedRevision).toMatchObject({ status: 'accepted', taskId: expect.any(String) });
    const claimed = await step<{ state: string; claimedBy: { name: string } }>(
      '5. Exception claimed',
      post(`/coordination/tasks/${approvedRevision.taskId}/claim`, 'claim-exception', {}, 'planner'),
      afterCut,
    );
    expect(claimed).toMatchObject({ state: 'claimed', claimedBy: { role: 'planner', name: 'Dana' } });
    const tasks = (await agent.get('/api/v1/coordination/inbox').set(ACTING_ROLE_HEADER, 'planner').query({ role: 'planner' }).expect(200)).body.tasks as { id: string; state: string }[];
    expect(tasks).toEqual([expect.objectContaining({ id: approvedRevision.taskId, state: 'claimed' })]);

    // 6. A to folding and folded; then A and B to finished goods.
    const toFolding = await requestTransfer(cutA!.stockItemId, 'guillotine-out', 'folding-in', 8);
    await step('6. Dispatch A to folding', post(`/ledger/transfers/${toFolding}/dispatch`, 'dispatch-folding'), { ...afterCut, guillotineOut: '6 B', inTransit: '8 A' });
    const atFolding = { ...afterCut, guillotineOut: '6 B', foldingIn: '8 A' };
    await step('6. Receive at folding', post(`/ledger/transfers/${toFolding}/receive`, 'receive-folding', { quantity: 8 }), atFolding);

    // The planner sees the proposed work order revision and confirms it: the 8 A at folding become 6
    // A that continue and 2 surplus (S), where they lie. Folding must acknowledge before folding more.
    const proposal = (await agent.get('/api/v1/planning/work-order-revisions/proposal').query({ orderItemId: panels }).expect(200))
      .body as { quantity: number; split: { continuing: number; surplus: number; locationCode: string } };
    expect(proposal).toMatchObject({ quantity: 6, split: { continuing: 6, surplus: 2, locationCode: 'folding-in' } });
    type Revised = {
      split: { continuing: { partGroupId: string; stockItemId: string }; surplus: { partGroupId: string; stockItemId: string } };
      acknowledgmentTaskId: string;
      surplusTaskId: string;
    };
    const atFoldingSplit = { ...atFolding, foldingIn: '6 A, 2 S', surplusPanels: 2 };
    const revised2 = await step<Revised>(
      '6. Work order revision 2 released',
      post('/planning/work-order-revisions', 'release-revision-2', { orderItemId: panels, quantity: 6 }),
      atFoldingSplit,
      (body) => {
        letters.set(body.split.continuing.stockItemId, 'A');
        letters.set(body.split.surplus.stockItemId, 'S');
      },
    );
    const foldReport = {
      operation: 'fold',
      partGroupId: revised2.split.continuing.partGroupId,
      stationId: station('folding'),
      quantity: 6,
    };
    // The supervisor's open tasks, for every role: the exception is resolved by the release, which
    // raised folding's acknowledgment and the planner's surplus decision.
    const openTasks = async () =>
      ((await agent.get('/api/v1/coordination/tasks').expect(200)).body as { role: string; kind: string; state: string }[])
        .map((task) => `${task.role} ${task.kind} ${task.state}`)
        .sort();
    expect(await openTasks()).toEqual(['operator revision-acknowledgment open', 'planner surplus-decision open']);
    // The panels are at folding's input, so the acknowledgment is in folding's inbox and not the guillotine's.
    const operatorTasks = async (code: string) =>
      ((await agent.get('/api/v1/coordination/inbox').set(ACTING_ROLE_HEADER, 'operator').query({ role: 'operator', stationId: station(code) }).expect(200)).body.tasks as { id: string; stationId?: string }[]).map(
        (task) => [task.id, task.stationId],
      );
    expect(await operatorTasks('folding')).toEqual([[revised2.acknowledgmentTaskId, station('folding')]]);
    expect(await operatorTasks('guillotine')).toEqual([]);
    expect((await post('/production/reports', 'fold-unacknowledged', foldReport)()).body).toMatchObject({ status: 409, code: 'revision-not-acknowledged' });
    const fold = post('/production/reports', 'fold', foldReport);
    const acknowledged = await step<{ state: string; claimedBy: { name: string } }>(
      '6. Folding acknowledges the revision',
      post(`/coordination/tasks/${revised2.acknowledgmentTaskId}/acknowledge`, 'acknowledge-revision-2'),
      atFoldingSplit,
    );
    expect(acknowledged).toMatchObject({ state: 'resolved', claimedBy: { role: 'operator', name: 'Sam' } });

    const afterFold = { ...atFoldingSplit, foldingIn: '2 S', foldingOut: '6 A' };
    const folded = await step<{ partGroup: { stockItemId: string } }>('6. Report fold', fold, afterFold, (body) => letters.set(body.partGroup.stockItemId, 'A'));

    // The planner claims the surplus task and keeps the 2 panels as general stock: they leave
    // O-101's demand where they lie (still 2 S at folding), with their lineage.
    const keep = post(`/production/surplus-groups/${revised2.split.surplus.partGroupId}/decision`, 'keep-surplus', { disposition: 'general_stock' });
    expect((await post(`/production/surplus-groups/${revised2.split.surplus.partGroupId}/decision`, 'keep-unclaimed', { disposition: 'general_stock' })()).body).toMatchObject({
      status: 409,
      code: 'task-not-claimed',
    });
    await step('6. Surplus task claimed', post(`/coordination/tasks/${revised2.surplusTaskId}/claim`, 'claim-surplus', {}, 'planner'), afterFold);
    const kept = { ...afterFold, surplusPanels: 0, generalStock: 2 };
    expect(await step('6. Surplus kept as general stock', keep, kept)).toMatchObject({ disposition: 'general_stock' });
    const plannerTasks = (await agent.get('/api/v1/coordination/inbox').set(ACTING_ROLE_HEADER, 'planner').query({ role: 'planner' }).expect(200)).body.tasks as unknown[];
    expect(plannerTasks).toEqual([]);
    expect(await openTasks()).toEqual([]);

    const aOut = await requestTransfer(folded.partGroup.stockItemId, 'folding-out', 'finished-goods', 6);
    await step('6. Dispatch A to finished goods', post(`/ledger/transfers/${aOut}/dispatch`, 'dispatch-a'), { ...kept, foldingOut: '–', inTransit: '6 A' });
    const aPlaced = { ...kept, foldingOut: '–', finished: '6 A' };
    await step('6. Receive A at finished goods', post(`/ledger/transfers/${aOut}/receive`, 'receive-a', { quantity: 6 }), aPlaced);
    const bOut = await requestTransfer(cutB!.stockItemId, 'guillotine-out', 'finished-goods', 6);
    await step('6. Dispatch B to finished goods', post(`/ledger/transfers/${bOut}/dispatch`, 'dispatch-b'), { ...aPlaced, guillotineOut: '–', inTransit: '6 B' });
    const bPlaced = { ...aPlaced, guillotineOut: '–', finished: '6 A, 6 B' };
    await step('6. Receive B at finished goods', post(`/ledger/transfers/${bOut}/receive`, 'receive-b', { quantity: 6 }), bPlaced);

    // O-101's timeline tells the whole story from the events, each step with its role, once
    // however often a step was resent.
    const timeline = (await agent.get(`/api/v1/ordering/orders/${orderIds[0]}/timeline`).expect(200)).body as {
      entries: { type: string; role: string; summary: string; occurredAt: string }[];
    };
    expect(timeline.entries.map((entry) => `${entry.role}: ${entry.summary}`)).toEqual([
      'system: Order imported from fictional-erp (1 line)',
      'planner: Order approved',
      'planner: Cutting job set up',
      'system: Layout candidate ready (2 sheets)',
      'planner: Layout released (2 sheets)',
      'planner: 2 sheets reserved',
      'operator: Cut 8 parts',
      'system: Revision 2 imported from fictional-erp: 8 → 6',
      'system: Alert to the planner: a revision awaits approval',
      'planner: Revision 2 approved, already in production: 8 → 6',
      'system: Task for the planner: revision exception',
      'planner: Dana claimed the revision exception',
      'planner: Revision exception resolved: released work order revision 2: 8 → 6, 2 held as surplus',
      'planner: Work order revision 2 released: 8 → 6, 2 parts split off as surplus',
      'system: Task for the operator: acknowledgment of changed instructions',
      'system: Task for the planner: surplus decision',
      'operator: Changed instructions acknowledged',
      'operator: Folded 6 parts',
      'planner: Dana claimed the surplus decision',
      'planner: Surplus decision resolved: kept as general stock',
      'planner: 2 surplus parts kept as general stock',
    ]);
    const times = timeline.entries.map((entry) => Date.parse(entry.occurredAt));
    expect(times).toEqual([...times].sort((a, b) => a - b));

    // The demo record (#183): no user id, the fictional planner, in the current event versions.
    expect(
      await psql(db, `SELECT claimed_by_name || ' ' || coalesce(claimed_by_user_id::text, '-') FROM coordination.task WHERE claimed_by_role = 'planner' ORDER BY claimed_at`),
    ).toBe('Dana -\nDana -\n');
    expect(await psql(db, `SELECT decided_by_role || ' ' || decided_by_name || ' ' || coalesce(decided_by_user_id::text, '-') FROM production.surplus_disposition`)).toBe(
      'planner Dana -\n',
    );
    expect(await psql(db, `SELECT (payload->'decidedBy')::text FROM platform.outbox_event WHERE type = 'SurplusDecided' AND schema_version = 2`)).toBe(
      '{"name": "Dana", "role": "planner"}\n',
    );

    // Events recorded before #183, in their first versions, still read the same.
    await psql(
      db,
      `UPDATE platform.outbox_event SET schema_version = 1 WHERE type = 'TaskClaimed';
       UPDATE platform.outbox_event SET schema_version = 1, payload = payload - 'decidedBy' WHERE type = 'SurplusDecided';`,
    );
    const old = (await agent.get(`/api/v1/ordering/orders/${orderIds[0]}/timeline`).expect(200)).body as typeof timeline;
    expect(old.entries.map((entry) => `${entry.role}: ${entry.summary}`)).toEqual(timeline.entries.map((entry) => `${entry.role}: ${entry.summary}`));
  });
});

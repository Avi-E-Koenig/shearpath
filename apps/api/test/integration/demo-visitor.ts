import type { INestApplication } from '@nestjs/common';
import type { WorkspaceId } from '@shearpath/platform';
import request from 'supertest';

// A visitor driving the demo over REST, for the integration tests that need a workspace at demo
// step 3: the plant from the demo seed, then intake, the two orders and a draft cutting job.

export type Visitor = Awaited<ReturnType<typeof visitor>>;

/** A visitor on the current demo workspace, with its plant's locations by code. */
export async function visitor(app: INestApplication) {
  const agent = request.agent(app.getHttpServer());
  const { workspaceId } = (await agent.get('/api/v1/session').expect(200)).body as { workspaceId: WorkspaceId };
  const locations = (await agent.get('/api/v1/ledger/locations').expect(200)).body as { id: string; code: string }[];
  const at = (code: string) => locations.find((location) => location.code === code)!.id;
  let key = 0;
  const post = async (path: string, body: object, status: number) =>
    (await agent.post(`/api/v1${path}`).set('Idempotency-Key', `k${++key}`).send(body).expect(status)).body;
  return { agent, workspaceId, at, post };
}

/** Demo steps 1 to 3 in the visitor's workspace: a draft job for the two orders. */
export async function draftJob(v: Visitor, run: string, options: { lotId?: string; sheets?: number } = {}) {
  const lotId =
    options.lotId ??
    (await v.post('/inventory/lots', { locationId: v.at('rack-a1'), sheets: options.sheets ?? 10, material: 'aluminium', thicknessMm: 2, widthMm: 1000, lengthMm: 1500 }, 201)).lotId;
  const order = (name: string, width: number, quantity: number) => ({
    sourceOrderId: `${name}-${run}`,
    sourceRevision: '1',
    customer: 'Fictional Fabrication Ltd',
    items: [{ sourceLineId: `${name}-1`, material: 'aluminium', thickness: 2, width, length: 500, unit: 'mm', quantity, rotationAllowed: true }],
  });
  const imported = await v.post('/ordering/imports', { sourceSystem: 'fictional-erp', orders: [order('O-101', 500, 8), order('O-102', 300, 6)] }, 201);
  const orderIds = (imported.records as { orderId: string }[]).map((record) => record.orderId);
  for (const orderId of orderIds) await v.post(`/ordering/orders/${orderId}/approve`, {}, 200);
  const orders = (await v.agent.get('/api/v1/ordering/orders').expect(200)).body as { id: string; items: { orderItemId: string }[] }[];
  const [panels, blanks] = orderIds.map((id) => orders.find((found) => found.id === id)!.items[0]!.orderItemId);
  const [profile] = (await v.agent.get('/api/v1/planning/cutting-profiles').expect(200)).body as { id: string }[];
  const items = [
    { orderItemId: panels, route: 'cut-fold' },
    { orderItemId: blanks, route: 'cut' },
  ];
  const { cuttingJobId } = await v.post('/planning/cutting-jobs', { cuttingProfileRevisionId: profile!.id, lotId, items }, 201);
  return { cuttingJobId: cuttingJobId as string, lotId: lotId as string };
}


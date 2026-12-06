import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, test } from '@playwright/test';

// The live-solve smoke test (#34, ADR 0009, ADR 0010): through the proxy, the api queues a re-solve
// of the two-order demo job, solver-worker claims it, runs the pinned PackingSolver in its own
// container, and the solver's layout appears on the job as a candidate. Tagged @live: it runs in
// CI's separate Live solve job (`pnpm test:live`), not in the required Backend tests.

test('a live re-solve of the two-order demo job produces a solver candidate', { tag: '@live' }, async ({ request }) => {
  test.setTimeout(120_000);
  const id = randomUUID();
  // Each request names the role it acts in (ADR 0022): intake is the warehouse's, the rest the planner's.
  const post = async (path: string, data: object, status: number) => {
    const role = path.startsWith('/inventory/') ? 'warehouse' : 'planner';
    const response = await request.post(`/api/v1${path}`, { data, headers: { 'Idempotency-Key': `${path}-${id}`, 'Acting-Role': role } });
    expect(response.status(), await response.text()).toBe(status);
    return response.json();
  };
  const get = async (path: string, api: APIRequestContext = request) => (await api.get(`/api/v1${path}`, { headers: { 'Acting-Role': 'planner' } })).json();

  await get('/session');
  const locations = (await get('/ledger/locations')) as { id: string; code: string }[];
  const rack = locations.find((location) => location.code === 'rack-a1')!.id;
  const { lotId } = await post('/inventory/lots', { locationId: rack, sheets: 10, material: 'aluminium', thicknessMm: 2, widthMm: 1000, lengthMm: 1500 }, 201);
  const order = (name: string, width: number, quantity: number) => ({
    sourceOrderId: `${name}-${id}`,
    sourceRevision: '1',
    customer: 'Fictional Fabrication Ltd',
    items: [{ sourceLineId: `${name}-1`, material: 'aluminium', thickness: 2, width, length: 500, unit: 'mm', quantity, rotationAllowed: true }],
  });
  const imported = await post('/ordering/imports', { sourceSystem: 'fictional-erp', orders: [order('O-101', 500, 8), order('O-102', 300, 6)] }, 201);
  const orderIds = (imported.records as { orderId: string }[]).map((record) => record.orderId);
  for (const orderId of orderIds) await post(`/ordering/orders/${orderId}/approve`, {}, 200);
  const orders = (await get('/ordering/orders')) as { id: string; items: { orderItemId: string }[] }[];
  const [panels, blanks] = orderIds.map((orderId) => orders.find((found) => found.id === orderId)!.items[0]!.orderItemId);
  const [profile] = (await get('/planning/cutting-profiles')) as { id: string }[];
  const items = [
    { orderItemId: panels, route: 'cut-fold' },
    { orderItemId: blanks, route: 'cut' },
  ];
  const { cuttingJobId } = await post('/planning/cutting-jobs', { cuttingProfileRevisionId: profile!.id, lotId, items }, 201);

  const { solveJobId } = await post(`/planning/cutting-jobs/${cuttingJobId}/solve`, {}, 202);
  await expect
    .poll(async () => ((await get(`/planning/cutting-jobs/${cuttingJobId}`)).solves as { state: string }[])[0]!.state, { timeout: 90_000 })
    .toBe('done');

  const job = await get(`/planning/cutting-jobs/${cuttingJobId}`);
  expect(job.solves).toEqual([expect.objectContaining({ id: solveJobId, state: 'done', solverCommit: expect.stringMatching(/^[0-9a-f]{40}$/) })]);
  // What the attempt measured (#124): the solver binary's own peak, sampled inside the worker's container.
  const [solve] = job.solves as { runSeconds: number; firstLayoutSeconds: number; memoryLimitMb: number; peakMemoryMb: number }[];
  expect(solve!.runSeconds).toBeGreaterThan(0);
  expect(solve!.firstLayoutSeconds).toBeGreaterThanOrEqual(0);
  expect(solve!.firstLayoutSeconds).toBeLessThanOrEqual(solve!.runSeconds);
  expect(solve!.memoryLimitMb).toBeGreaterThan(0);
  // Sampled as the solver starts, so even a solve faster than the 250 ms timer has one; a floor in
  // whole MB rounded down, so it can be 0 MB.
  expect(solve!.peakMemoryMb).toBeGreaterThanOrEqual(0);
  expect(job.candidates.map((candidate: { source: string; sheets: number }) => [candidate.source, candidate.sheets])).toEqual([
    ['precomputed', 2],
    ['solver', 2],
  ]);
});

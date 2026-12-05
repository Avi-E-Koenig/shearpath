// The demo plant's steps through the api, for a spec whose view comes after them (#213): each
// call names the role it acts in (ADR 0022), as the role's view would. Specs share one demo
// workspace, so every helper returns the ids of what it made, and nothing is left awaiting approval.
import { expect, type Page } from '@playwright/test';

let key = 0;
export async function call<T = Record<string, unknown>>(page: Page, method: 'get' | 'post', path: string, role: string, data?: object): Promise<T> {
  const headers: Record<string, string> = { 'Acting-Role': role };
  if (method === 'post') headers['Idempotency-Key'] = `plant-setup-${Date.now()}-${key++}`;
  const response = await page.request[method](`/api/v1${path}`, { headers, ...(data ? { data } : {}) });
  expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
  return (response.status() === 204 ? undefined : await response.json()) as T;
}

export const locationIdOf = async (page: Page, code: string) =>
  (await call<{ id: string; code: string }[]>(page, 'get', '/ledger/locations', 'warehouse')).find((location) => location.code === code)!.id;
export const stationIdOf = async (page: Page, code: string) =>
  (await call<{ id: string; code: string }[]>(page, 'get', '/production/stations', 'operator')).find((station) => station.code === code)!.id;

type Job = {
  id: string;
  releasedCandidateId: string;
  reservation: { reservationId: string };
  candidates: { id: string; source: string; sheets: number; layout?: { sheets: { waste: unknown[] }[] } }[];
  workOrders: { workOrderId: string; orderItemId: string; quantity: number }[];
};

/**
 * Steps 1 to 4 for the two-order story: an intake of 10 sheets, O-101 (8 panels, cut then fold)
 * and O-102 (6 blanks, cut) imported and approved, a job for both released with the precomputed
 * layout, and its sheets issued to the guillotine and received there.
 */
export async function releasedAndIssued(page: Page) {
  const rack = await locationIdOf(page, 'rack-a1');
  const { lotId } = await call(page, 'post', '/inventory/lots', 'warehouse', { locationId: rack, sheets: 10, material: 'aluminium', thicknessMm: 2, widthMm: 1000, lengthMm: 1500 });
  const run = `S${Date.now().toString(36).toUpperCase()}`;
  const order = (name: string, width: number, quantity: number) => ({
    sourceOrderId: `${name}-${run}`,
    sourceRevision: '1',
    customer: 'Fictional Fabrication Ltd',
    items: [{ sourceLineId: `${name}-1`, material: 'aluminium', thickness: 2, width, length: 500, unit: 'mm', quantity, rotationAllowed: true }],
  });
  const orders = [order('O-101', 500, 8), order('O-102', 300, 6)];
  const imported = await call(page, 'post', '/ordering/imports', 'planner', { sourceSystem: 'fictional-erp', orders });
  const orderIds = (imported.records as { orderId: string }[]).map((record) => record.orderId);
  for (const orderId of orderIds) await call(page, 'post', `/ordering/orders/${orderId}/approve`, 'planner', {});
  const listed = await call<{ id: string; items: { orderItemId: string }[] }[]>(page, 'get', '/ordering/orders', 'planner');
  const [panels, blanks] = orderIds.map((orderId) => listed.find((found) => found.id === orderId)!.items[0]!.orderItemId);
  const [profile] = await call<{ id: string }[]>(page, 'get', '/planning/cutting-profiles', 'planner');
  const { cuttingJobId } = await call(page, 'post', '/planning/cutting-jobs', 'planner', {
    cuttingProfileRevisionId: profile!.id,
    lotId,
    items: [
      { orderItemId: panels, route: 'cut-fold' },
      { orderItemId: blanks, route: 'cut' },
    ],
  });
  const jobPath = `/planning/cutting-jobs/${cuttingJobId}`;
  await expect.poll(async () => (await call<Job>(page, 'get', jobPath, 'planner')).candidates.some((c) => c.source === 'precomputed')).toBe(true);
  const candidate = (await call<Job>(page, 'get', jobPath, 'planner')).candidates.find((c) => c.source === 'precomputed')!;
  await call(page, 'post', `${jobPath}/release`, 'planner', { candidateId: candidate.id });
  const job = await call<Job>(page, 'get', jobPath, 'planner');
  const lot = (await call<{ id: string; stockItemId: string }[]>(page, 'get', '/inventory/lots', 'warehouse')).find((found) => found.id === lotId)!;
  const { transferId } = await call(page, 'post', '/ledger/transfers', 'warehouse', {
    itemId: lot.stockItemId,
    fromLocationId: rack,
    toLocationId: await locationIdOf(page, 'guillotine-in'),
    quantity: candidate.sheets,
  });
  await call(page, 'post', `/inventory/reservations/${job.reservation.reservationId}/issue`, 'warehouse', { transferId });
  await call(page, 'post', `/ledger/transfers/${transferId}/receive`, 'warehouse', { quantity: candidate.sheets });
  return { job, panels: orders[0]!.sourceOrderId, panelsItem: panels!, orderIds };
}

/** Moves the `quantity` parts of `itemId` at `from` to `to`, as the warehouse: requested, dispatched and received. */
export async function moveParts(page: Page, itemId: string, from: string, to: string, quantity: number) {
  const { transferId } = await call(page, 'post', '/ledger/transfers', 'warehouse', {
    itemId,
    fromLocationId: await locationIdOf(page, from),
    toLocationId: await locationIdOf(page, to),
    quantity,
  });
  await call(page, 'post', `/ledger/transfers/${transferId}/dispatch`, 'warehouse', {});
  await call(page, 'post', `/ledger/transfers/${transferId}/receive`, 'warehouse', { quantity });
}

/** The parts of `quantity` pieces that appeared at `code` since `before` (item ids there then). */
export async function newPartsAt(page: Page, code: string, before: Set<string>, quantity: number) {
  const at = await locationIdOf(page, code);
  const balances = await call<{ itemId: string; locationId: string; quantity: number }[]>(page, 'get', '/ledger/balances', 'warehouse');
  return balances.find((balance) => balance.locationId === at && !before.has(balance.itemId) && balance.quantity === quantity)!.itemId;
}
export async function itemsAt(page: Page, code: string) {
  const at = await locationIdOf(page, code);
  const balances = await call<{ itemId: string; locationId: string }[]>(page, 'get', '/ledger/balances', 'warehouse');
  return new Set(balances.filter((balance) => balance.locationId === at).map((balance) => balance.itemId));
}

/** Step 5 as the guillotine, as planned: the released job's cut. The new part groups' item ids at guillotine-out, by pieces. */
export async function reportCut(page: Page, job: Job) {
  const before = await itemsAt(page, 'guillotine-out');
  const sheets = job.candidates.find((candidate) => candidate.id === job.releasedCandidateId)!;
  await call(page, 'post', '/production/reports', 'operator', {
    operation: 'cut',
    cuttingJobId: job.id,
    stationId: await stationIdOf(page, 'guillotine'),
    scrapLocationId: await locationIdOf(page, 'scrap'),
    sheetsConsumed: sheets.sheets,
    parts: job.workOrders.map((workOrder) => ({ workOrderId: workOrder.workOrderId, quantity: workOrder.quantity })),
    scrapStrips: sheets.layout?.sheets.reduce((strips, sheet) => strips + sheet.waste.length, 0) ?? 0,
  });
  return { panels: await newPartsAt(page, 'guillotine-out', before, 8), blanks: await newPartsAt(page, 'guillotine-out', before, 6) };
}

type Task = { id: string; kind: string; title: string; subject: { id: string } };
const tasksFor = async (page: Page, role: string, query = '') =>
  (await call<{ tasks: Task[] }>(page, 'get', `/coordination/inbox?role=${role}${query}`, role)).tasks;

/**
 * Release B as the planner, after the cut: the upstream system's O-101 revision 2 (8 → 6) is
 * approved, the exception claimed, and work order revision 2 released, splitting the 8 where they lie.
 */
export async function reviseMidProduction(page: Page, orderId: string, orderItemId: string) {
  const order = (
    await call<{ id: string; sourceOrderId: string; sourceSystem: string; customer: string; items: { sourceLineId: string; material: string; thicknessMm: number; widthMm: number; lengthMm: number; rotationAllowed: boolean }[] }[]>(
      page,
      'get',
      '/ordering/orders',
      'planner',
    )
  ).find((found) => found.id === orderId)!;
  const items = order.items.map((item) => ({
    sourceLineId: item.sourceLineId,
    material: item.material,
    thickness: item.thicknessMm,
    width: item.widthMm,
    length: item.lengthMm,
    unit: 'mm',
    quantity: 6,
    rotationAllowed: item.rotationAllowed,
  }));
  await call(page, 'post', '/ordering/imports', 'planner', { sourceSystem: order.sourceSystem, orders: [{ sourceOrderId: order.sourceOrderId, sourceRevision: '2', customer: order.customer, items }] });
  await call(page, 'post', `/ordering/orders/${order.id}/revisions/2/approve`, 'planner', {});
  let task: Task | undefined;
  await expect
    .poll(async () => {
      task = (await tasksFor(page, 'planner')).find((found) => found.kind === 'order-revision-exception' && found.subject.id === order.id);
      return Boolean(task);
    })
    .toBe(true);
  await call(page, 'post', `/coordination/tasks/${task!.id}/claim`, 'planner', {});
  await call(page, 'post', '/planning/work-order-revisions', 'planner', { orderItemId, quantity: 6 });
  return order.sourceOrderId;
}

/** Folding's open task about `sourceOrderId`'s changed instructions, and the planner's surplus task. */
export async function revisionTasks(page: Page, sourceOrderId: string) {
  const folding = await stationIdOf(page, 'folding');
  const acknowledgment = (await tasksFor(page, 'operator', `&stationId=${folding}`)).find((task) => task.kind === 'revision-acknowledgment' && task.title.includes(sourceOrderId));
  const surplus = (await tasksFor(page, 'planner')).find((task) => task.kind === 'surplus-decision' && task.title.includes(sourceOrderId));
  return { acknowledgment, surplus };
}

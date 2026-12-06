// The Warehouse view on web-next (#212), in demo mode: what the warehouse does in the demo story
// (steps 1, 4 and 6's moves), through the same names and test ids as the Vue view's specs. The
// planner's steps before an issue go through the api. The demo workspace is shared, so each test
// finds its own lot, job and transfers by their ids.
import { expect, type Page, test } from '@playwright/test';
import { gridRows, searchGrid } from '../grids.ts';

test.describe.configure({ mode: 'serial' });

let key = 0;
const call = async (page: Page, method: 'get' | 'post', path: string, role: string, data?: object) => {
  const headers: Record<string, string> = { 'Acting-Role': role };
  if (method === 'post') headers['Idempotency-Key'] = `warehouse-spec-${Date.now()}-${key++}`;
  const response = await page.request[method](`/api/v1${path}`, { headers, ...(data ? { data } : {}) });
  expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
  return response.status() === 204 ? undefined : response.json();
};
type Lot = { id: string; stockItemId: string; locationId: string; onHand: number; reserved: number; free: number };
const lotsOf = async (page: Page) => (await call(page, 'get', '/inventory/lots', 'warehouse')) as Lot[];
let sheets = 11 + Math.floor(Math.random() * 40);
/**
 * Records an intake of the demo's 1000×1500 sheets with the form (the precomputed layout is for
 * those), as many as no other new lot has (other specs record intakes at the same time); the new lot.
 */
async function intake(page: Page) {
  const mine = ++sheets;
  await page.getByLabel('Sheets').fill(String(mine));
  await page.getByRole('button', { name: 'Record intake' }).click();
  let lot: Lot | undefined;
  await expect
    .poll(async () => {
      lot = (await lotsOf(page)).find((found) => found.onHand === mine && found.free === mine);
      return Boolean(lot);
    })
    .toBe(true);
  return lot!;
}
const locationIdOf = async (page: Page, code: string) =>
  ((await call(page, 'get', '/ledger/locations', 'warehouse')) as { id: string; code: string }[]).find((location) => location.code === code)!.id;

/** As the planner: imports and approves the two demo orders, and plans and releases a job from `lotId`; the job's id. */
async function releaseJob(page: Page, lotId: string) {
  const run = `${Date.now()}`;
  const order = (name: string, width: number, quantity: number) => ({
    sourceOrderId: `${name}-W${run}`,
    sourceRevision: '1',
    customer: 'Fictional Fabrication Ltd',
    items: [{ sourceLineId: `${name}-1`, material: 'aluminium', thickness: 2, width, length: 500, unit: 'mm', quantity, rotationAllowed: true }],
  });
  const imported = await call(page, 'post', '/ordering/imports', 'planner', { sourceSystem: 'fictional-erp', orders: [order('O-101', 500, 8), order('O-102', 300, 6)] });
  const orderIds = (imported.records as { orderId: string }[]).map((record) => record.orderId);
  for (const orderId of orderIds) await call(page, 'post', `/ordering/orders/${orderId}/approve`, 'planner', {});
  const orders = (await call(page, 'get', '/ordering/orders', 'planner')) as { id: string; items: { orderItemId: string }[] }[];
  const [panels, blanks] = orderIds.map((orderId) => orders.find((found) => found.id === orderId)!.items[0]!.orderItemId);
  const [profile] = (await call(page, 'get', '/planning/cutting-profiles', 'planner')) as { id: string }[];
  const { cuttingJobId } = await call(page, 'post', '/planning/cutting-jobs', 'planner', {
    cuttingProfileRevisionId: profile!.id,
    lotId,
    items: [
      { orderItemId: panels, route: 'cut-fold' },
      { orderItemId: blanks, route: 'cut' },
    ],
  });
  let candidate: { id: string } | undefined;
  await expect
    .poll(async () => {
      const job = (await call(page, 'get', `/planning/cutting-jobs/${cuttingJobId}`, 'planner')) as { candidates: { id: string; source: string }[] };
      candidate = job.candidates.find((found) => found.source === 'precomputed');
      return Boolean(candidate);
    })
    .toBe(true);
  await call(page, 'post', `/planning/cutting-jobs/${cuttingJobId}/release`, 'planner', { candidateId: candidate!.id });
  return cuttingJobId as string;
}

test.beforeEach(async ({ page }) => {
  await page.goto('/warehouse');
  await expect(page.getByTestId('live-status')).toHaveText('live');
});

test('the warehouse records an intake, issues a released job’s sheets to the guillotine, and receives them', async ({ page }) => {
  // Intake: a new lot at the chosen rack, with its sheets free and on hand.
  await expect(page.getByLabel('At', { exact: true })).not.toHaveValue('');
  const lot = await intake(page);
  const lots = page.getByRole('region', { name: 'Lots' });
  await expect(lots.locator('tr', { hasText: lot.id.slice(0, 8) })).toContainText(new RegExp(`aluminium 2 mm 1000×1500\\s*rack-a1\\s*${lot.onHand}\\s*0\\s*${lot.onHand}`));

  // The planner releases a job from it: it shows here live, its reservation active and the lot's sheets reserved.
  const jobId = await releaseJob(page, lot.id);
  const released = page.getByRole('region', { name: 'Released jobs' }).locator('li', { hasText: `Job ${jobId.slice(0, 8)}` });
  await expect(released).toContainText('2 sheets, reservation active');
  await expect(lots.locator('tr', { hasText: lot.id.slice(0, 8) })).toContainText(new RegExp(`${lot.onHand}\\s*2\\s*${lot.onHand - 2}`));

  // Step 4: issue, then receive at the guillotine.
  await released.getByRole('button', { name: 'Issue to guillotine' }).click();
  await expect(released).toContainText('reservation issued');
  await expect(released.getByRole('button', { name: 'Issue to guillotine' })).toHaveCount(0);
  const transfers = page.getByRole('region', { name: 'Transfers' });
  const toGuillotine = gridRows(transfers, 'guillotine-in', '0 / 2');
  await expect(toGuillotine.first()).toContainText('in transit');
  const arrived = gridRows(transfers, 'guillotine-in', '2 / 2');
  const arrivedBefore = await arrived.count();
  await toGuillotine.first().getByRole('button', { name: 'Receive' }).click();
  await expect(arrived).toHaveCount(arrivedBefore + 1);
  const balances = page.getByRole('region', { name: 'Balances' });
  await searchGrid(balances, 'guillotine-in');
  await expect(gridRows(balances, 'guillotine-in').first()).toBeVisible();
});

test('the warehouse moves cut parts on with a two-sided transfer', async ({ page }) => {
  // Setup through the api: a lot, a released job issued and received at the guillotine, and the cut reported.
  const lot = await intake(page);
  const jobId = await releaseJob(page, lot.id);
  type Job = {
    releasedCandidateId: string;
    reservation: { reservationId: string };
    candidates: { id: string; sheets: number; layout?: { sheets: { waste: unknown[] }[] } }[];
    workOrders: { workOrderId: string; quantity: number }[];
  };
  const job = (await call(page, 'get', `/planning/cutting-jobs/${jobId}`, 'planner')) as Job;
  const sheets = job.candidates.find((candidate) => candidate.id === job.releasedCandidateId)!;
  const { transferId } = await call(page, 'post', '/ledger/transfers', 'warehouse', {
    itemId: lot.stockItemId,
    fromLocationId: lot.locationId,
    toLocationId: await locationIdOf(page, 'guillotine-in'),
    quantity: sheets.sheets,
  });
  await call(page, 'post', `/inventory/reservations/${job.reservation.reservationId}/issue`, 'warehouse', { transferId });
  await call(page, 'post', `/ledger/transfers/${transferId}/receive`, 'warehouse', { quantity: sheets.sheets });
  const out = await locationIdOf(page, 'guillotine-out');
  const outBefore = new Set(
    ((await call(page, 'get', '/ledger/balances', 'warehouse')) as { itemId: string; locationId: string }[]).filter((b) => b.locationId === out).map((b) => b.itemId),
  );
  const stations = (await call(page, 'get', '/production/stations', 'operator')) as { id: string; code: string }[];
  await call(page, 'post', '/production/reports', 'operator', {
    operation: 'cut',
    cuttingJobId: jobId,
    stationId: stations.find((station) => station.code === 'guillotine')!.id,
    scrapLocationId: await locationIdOf(page, 'scrap'),
    sheetsConsumed: sheets.sheets,
    parts: job.workOrders.map((workOrder) => ({ workOrderId: workOrder.workOrderId, quantity: workOrder.quantity })),
    scrapStrips: sheets.layout?.sheets.reduce((strips, sheet) => strips + sheet.waste.length, 0) ?? 0,
  });
  const balancesNow = (await call(page, 'get', '/ledger/balances', 'warehouse')) as { itemId: string; locationId: string; quantity: number }[];
  const panels = balancesNow.find((b) => b.locationId === out && !outBefore.has(b.itemId) && b.quantity === 8)!.itemId;

  // The cut panels land at the guillotine's output live.
  const balances = page.getByRole('region', { name: 'Balances' });
  await searchGrid(balances, `parts ${panels.slice(0, 8)}`);
  await expect(gridRows(balances, 'guillotine-out', `parts ${panels.slice(0, 8)}`)).toContainText('8 pieces');
  // The user's own order: by location, last first (#253). It and the search stay through the live updates below.
  const byLocation = balances.getByRole('columnheader', { name: 'Location' });
  await byLocation.click();
  await byLocation.click();
  await expect(byLocation).toHaveAttribute('aria-sort', 'descending');

  // Choosing the stock fills in all of it; nothing moves without a destination.
  const moveForm = page.getByRole('group', { name: 'Move stock' });
  const dispatch = moveForm.getByRole('button', { name: 'Dispatch' });
  await expect(dispatch).toBeDisabled();
  await moveForm.getByRole('combobox', { name: 'Stock to move' }).selectOption({ label: `parts ${panels.slice(0, 8)} at guillotine-out (8)` });
  await expect(moveForm.getByLabel('Quantity')).toHaveValue('8');
  await expect(dispatch).toBeDisabled();
  await moveForm.getByRole('combobox', { name: 'Destination' }).selectOption({ label: 'folding-in' });
  await dispatch.click();

  // Dispatched at once; received at folding, the parts are there.
  const toFolding = gridRows(page.getByRole('region', { name: 'Transfers' }), 'folding-in', '0 / 8');
  await expect(toFolding.first()).toContainText('in transit');
  await toFolding.first().getByRole('button', { name: 'Receive' }).click();
  await expect(gridRows(balances, 'folding-in', `parts ${panels.slice(0, 8)}`)).toContainText('8 pieces');
  await expect(balances.getByRole('searchbox')).toHaveValue(`parts ${panels.slice(0, 8)}`);
  await expect(byLocation).toHaveAttribute('aria-sort', 'descending');
  const shown = balances.getByRole('row').filter({ has: page.getByRole('gridcell') });
  await expect(shown.filter({ hasNotText: `parts ${panels.slice(0, 8)}` })).toHaveCount(0);
  const locations = await shown.evaluateAll((rows) => rows.map((row) => row.querySelectorAll('[role="gridcell"]')[1]?.textContent ?? ''));
  expect(locations).toContain('folding-in');
  expect(locations).toEqual([...locations].sort((a, b) => b.localeCompare(a)));
});

test('raw sheets leave the warehouse only by issue: a move is refused beside the form', async ({ page }) => {
  const lot = await intake(page);
  const moveForm = page.getByRole('group', { name: 'Move stock' });
  await moveForm.getByRole('combobox', { name: 'Stock to move' }).selectOption(`${lot.stockItemId}@${lot.locationId}`);
  await expect(moveForm.getByLabel('Quantity')).toHaveValue(String(lot.onHand));
  await moveForm.getByRole('combobox', { name: 'Destination' }).selectOption({ label: 'folding-in' });
  await moveForm.getByRole('button', { name: 'Dispatch' }).click();
  await expect(page.getByRole('region', { name: 'Transfers' }).getByRole('alert')).toHaveText('raw material leaves the warehouse only by issuing a reservation');
});

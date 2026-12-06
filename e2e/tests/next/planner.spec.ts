// The Planner view on web-next (#211), in demo mode: what the planner does in the demo story (steps
// 2 and 3, and release B's mid-production change), through the same names and test ids as the
// Vue view's specs. The warehouse's and operator's steps between them go through the api, since
// their views aren't ported yet. The demo workspace is shared, so the tests run one at a time and
// each finds its own orders by what it just imported.
import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

let key = 0;
const call = async (page: Page, method: 'get' | 'post', path: string, role: string, data?: object) => {
  const headers: Record<string, string> = { 'Acting-Role': role };
  if (method === 'post') headers['Idempotency-Key'] = `planner-spec-${Date.now()}-${key++}`;
  const response = await page.request[method](`/api/v1${path}`, { headers, ...(data ? { data } : {}) });
  expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
  return response.status() === 204 ? undefined : response.json();
};

/** Records an intake of 10 sheets at rack-a1, as the warehouse; the new lot's id. */
async function intake(page: Page) {
  const locations = (await call(page, 'get', '/ledger/locations', 'warehouse')) as { id: string; code: string }[];
  const rack = locations.find((location) => location.code === 'rack-a1')!.id;
  const { lotId } = await call(page, 'post', '/inventory/lots', 'warehouse', { locationId: rack, sheets: 10, material: 'aluminium', thicknessMm: 2, widthMm: 1000, lengthMm: 1500 });
  return lotId as string;
}

/** Imports the two demo orders with the button and approves both; their upstream ids. */
async function importAndApprove(page: Page) {
  const orders = page.getByRole('region', { name: 'Orders' });
  const pending = orders.locator('tr', { has: page.getByRole('button', { name: 'Approve', exact: true }) });
  const before = await pending.count();
  await page.getByRole('button', { name: 'Import demo orders' }).click();
  await expect(pending).toHaveCount(before + 2);
  const imported = await pending.locator('td:first-child').allTextContents();
  const panels = imported.filter((id) => id.startsWith('O-101')).at(-1)!;
  const blanks = imported.filter((id) => id.startsWith('O-102')).at(-1)!;
  for (const order of [panels, blanks]) {
    await orders.locator(`tr[data-order="${order}"]`).getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(orders.locator(`tr[data-order="${order}"]`)).toContainText('accepted');
  }
  return { panels, blanks };
}

/** Plans a job for both orders from `lotId` and releases its precomputed layout; the job's short id. */
async function planAndRelease(page: Page, lotId: string, panels: string, blanks: string) {
  await page.getByLabel('Lot').selectOption(lotId);
  await page.getByLabel('Cutting profile').selectOption({ index: 0 });
  await page.getByLabel(new RegExp(`^${panels} `)).selectOption('cut-fold');
  await page.getByLabel(new RegExp(`^${blanks} `)).selectOption('cut');
  await page.getByRole('button', { name: 'Create cutting job' }).click();
  const job = page.getByRole('region', { name: /^Cutting job / });
  await expect(job.locator('tr[data-source="precomputed"]')).toContainText('2');
  return job;
}

test.beforeEach(async ({ page }) => {
  await page.goto('/planner');
  await expect(page.getByTestId('live-status')).toHaveText('live');
});

test('the planner imports and decides orders, plans a job from a new lot, and releases it', async ({ page }) => {
  // Intake elsewhere reaches the lot list live.
  const lotId = await intake(page);
  await expect(page.locator(`select:has(option[value="${lotId}"])`)).toHaveCount(1);

  const { panels, blanks } = await importAndApprove(page);
  // A rejected order leaves the routes; an accepted one's items are offered.
  const orders = page.getByRole('region', { name: 'Orders' });
  const pending = orders.locator('tr', { has: page.getByRole('button', { name: 'Reject', exact: true }) });
  const before = await pending.count();
  await page.getByRole('button', { name: 'Import demo orders' }).click();
  await expect(pending).toHaveCount(before + 2);
  // Both are rejected: an order left pending would be picked up by the demo story, which finds its
  // own orders as the ones awaiting approval.
  const extras = (await pending.locator('td:first-child').allTextContents()).slice(-2);
  for (const extra of extras) {
    await orders.locator(`tr[data-order="${extra}"]`).getByRole('button', { name: 'Reject', exact: true }).click();
    await expect(orders.locator(`tr[data-order="${extra}"]`)).toContainText('rejected');
  }
  const extra = extras.find((id) => id.startsWith('O-102'))!;
  await expect(page.getByLabel(new RegExp(`^${extra} `))).toHaveCount(0);
  await expect(page.getByLabel(new RegExp(`^${panels} `))).toHaveValue('');

  // Nothing to create without a lot.
  await expect(page.getByRole('button', { name: 'Create cutting job' })).toBeDisabled();
  const job = await planAndRelease(page, lotId, panels, blanks);
  await expect(job.getByRole('heading').first()).toContainText('— draft');
  await expect(page.getByRole('region', { name: 'Cutting jobs' }).getByRole('button', { name: /^Job \w+ — draft$/ }).first()).toBeVisible();

  // Solve again queues a live solve, listed under the job's solves.
  await job.getByRole('button', { name: 'Solve again' }).click();
  await expect(job.getByRole('listitem').filter({ hasText: /queued|running|succeeded|failed/ }).first()).toBeVisible();

  await job.locator('tr[data-source="precomputed"]').getByRole('button', { name: 'Release' }).click();
  await expect(job).toContainText('Reservation: reserved');
  await expect(job.locator('tr[data-source="precomputed"]')).toContainText('released');
  await expect(job.getByRole('button', { name: 'Solve again' })).toHaveCount(0);
});

test('a finished solve shows its run time, first layout and peak memory as a floor (#124)', async ({ page }) => {
  const lotId = await intake(page);
  await expect(page.locator(`select:has(option[value="${lotId}"])`)).toHaveCount(1);
  const { panels, blanks } = await importAndApprove(page);
  const job = await planAndRelease(page, lotId, panels, blanks);
  // A real solve's numbers depend on the machine (the @live spec checks those): the job's response
  // gets fixed ones, one solve measured in full and one whose peak went unmeasured.
  const measured = { runSeconds: 31.254, firstLayoutSeconds: 0.053, memoryLimitMb: 1024, peakMemoryMb: 87 };
  const unmeasured = { runSeconds: 120.004, memoryLimitMb: 2048 };
  await page.route(/\/api\/v1\/planning\/cutting-jobs\/[0-9a-f-]{36}$/, async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { solves: Record<string, unknown>[] };
    const [solve] = body.solves;
    if (solve) {
      body.solves = [
        { ...solve, state: 'done', ...measured },
        { ...solve, id: '00000000-0000-4000-8000-000000000124', state: 'failed', failure: 'the solver found no layout (time-limit)', ...unmeasured },
      ];
    }
    await route.fulfill({ response, json: body });
  });
  await job.getByRole('button', { name: 'Solve again' }).click();
  const lines = job.getByTestId('solve-measurements');
  await expect(lines).toHaveText(['ran 31.3 s · first layout at 0.05 s · peak memory ≥ 87 MB of 1024 MB', 'ran 120.0 s · memory limit 2048 MB']);
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('the mid-production change: the revision, the exception and its work order revision, and the surplus', async ({ page }) => {
  test.setTimeout(60_000);
  const lotId = await intake(page);
  await expect(page.locator(`select:has(option[value="${lotId}"])`)).toHaveCount(1);
  const { panels, blanks } = await importAndApprove(page);
  const job = await planAndRelease(page, lotId, panels, blanks);
  await job.locator('tr[data-source="precomputed"]').getByRole('button', { name: 'Release' }).click();
  await expect(job).toContainText('Reservation: reserved');
  const jobName = ((await job.getByRole('heading').first().textContent()) ?? '').match(/Job (\w+)/)![1]!;

  // The warehouse issues the sheets to the guillotine and receives them; the operator reports the cut.
  const send = page.getByRole('button', { name: 'Upstream system sends revision (O-101: 8 → 6)' });
  await expect(send).toBeDisabled();
  const jobs = (await call(page, 'get', '/planning/cutting-jobs', 'planner')) as { id: string }[];
  const jobId = jobs.find((found) => found.id.startsWith(jobName))!.id;
  type Job = {
    lotId: string;
    releasedCandidateId: string;
    reservation: { reservationId: string };
    candidates: { id: string; sheets: number; layout?: { sheets: { waste: unknown[] }[] } }[];
    workOrders: { workOrderId: string; quantity: number }[];
  };
  const detail = (await call(page, 'get', `/planning/cutting-jobs/${jobId}`, 'planner')) as Job;
  const released = detail.candidates.find((candidate) => candidate.id === detail.releasedCandidateId)!;
  const locations = (await call(page, 'get', '/ledger/locations', 'warehouse')) as { id: string; code: string }[];
  const at = (code: string) => locations.find((location) => location.code === code)!.id;
  const lot = ((await call(page, 'get', '/inventory/lots', 'warehouse')) as { id: string; stockItemId: string; locationId: string }[]).find((found) => found.id === lotId)!;
  const { transferId } = await call(page, 'post', '/ledger/transfers', 'warehouse', {
    itemId: lot.stockItemId,
    fromLocationId: lot.locationId,
    toLocationId: at('guillotine-in'),
    quantity: released.sheets,
  });
  await call(page, 'post', `/inventory/reservations/${detail.reservation.reservationId}/issue`, 'warehouse', { transferId });
  await call(page, 'post', `/ledger/transfers/${transferId}/receive`, 'warehouse', { quantity: released.sheets });
  const stations = (await call(page, 'get', '/production/stations', 'operator')) as { id: string; code: string }[];
  await call(page, 'post', '/production/reports', 'operator', {
    operation: 'cut',
    cuttingJobId: jobId,
    stationId: stations.find((station) => station.code === 'guillotine')!.id,
    scrapLocationId: at('scrap'),
    sheetsConsumed: released.sheets,
    parts: detail.workOrders.map((workOrder) => ({ workOrderId: workOrder.workOrderId, quantity: workOrder.quantity })),
    scrapStrips: released.layout?.sheets.reduce((strips, sheet) => strips + sheet.waste.length, 0) ?? 0,
  });

  // Once O-101 is cut, the upstream system's revision can arrive: it waits beside the order, and
  // the planner's inbox alerts them, live.
  const orders = page.getByRole('region', { name: 'Orders' });
  const inbox = page.getByRole('region', { name: 'Inbox' });
  await send.click();
  await expect(orders.locator(`tr[data-order="${panels}"]`).getByTestId('pending-revision')).toHaveText('revision 2 pending: 8 → 6');
  await expect(inbox.locator('li[data-kind="order-revision-pending"]', { hasText: panels })).toContainText(
    `${panels} revision 2 awaits approval: 8 → 6, already in production`,
  );
  await expect(send).toBeDisabled();

  // Approving it raises the exception; the planner claims it and reads the order's timeline.
  await orders.locator(`tr[data-order="${panels}"]`).getByRole('button', { name: 'Approve revision' }).click();
  await expect(orders.locator(`tr[data-order="${panels}"]`)).toContainText('500×500 × 6');
  const exception = inbox.locator('li[data-kind="order-revision-exception"]', { hasText: panels });
  await expect(exception).toContainText(`${panels} revision 2 is approved while in production: 8 → 6`);
  await expect(exception.getByTestId('work-order-revision-proposal')).toHaveCount(0);
  await exception.getByRole('button', { name: 'Claim' }).click();
  await expect(exception).toContainText('claimed by Dana (planner)');
  await exception.getByText('Order timeline').click();
  const timeline = exception.getByRole('list', { name: 'Order timeline' });
  await expect(timeline).toContainText('Revision 2 approved, already in production: 8 → 6');
  await expect(timeline.locator('li[data-type="TaskClaimed"][data-role="planner"]')).toContainText('Dana claimed the revision exception');

  // The proposal splits the 8 cut panels where they lie; releasing it resolves the exception and
  // leaves the planner a surplus decision, which they claim and settle.
  const proposal = exception.getByTestId('work-order-revision-proposal');
  await expect(proposal).toContainText('Proposed work order revision 2: 8 → 6. At guillotine-out, split 8: 6 continue, 2 held as surplus.');
  await proposal.getByRole('button', { name: 'Release revision 2' }).click();
  await expect(exception).toHaveCount(0);
  const surplus = inbox.locator('li[data-kind="surplus-decision"]', { hasText: panels });
  await expect(surplus).toContainText('2 surplus parts held at guillotine-out');
  await surplus.getByRole('button', { name: 'Claim' }).click();
  await expect(surplus).toContainText('claimed by Dana (planner)');
  await surplus.getByRole('button', { name: 'Keep as general stock' }).click();
  await expect(surplus).toHaveCount(0);
});

import { expect, type Page, test } from '@playwright/test';

// The demo story through the role views (#34), with two tabs of one visitor: the planner's and
// the warehouse's. What one does reaches the other live (ADR 0013), without a reload.

// The test's own reads name a role, as every request does (ADR 0022): the supervisor's, who reads everything.
const asSupervisor = { headers: { 'Acting-Role': 'supervisor' } };
const balancesAt = async (page: Page, locationId: string) =>
  ((await (await page.request.get('/api/v1/ledger/balances', asSupervisor)).json()) as { itemId: string; locationId: string; quantity: number }[]).filter(
    (balance) => balance.locationId === locationId,
  );
const locationIdOf = async (page: Page, code: string) =>
  ((await (await page.request.get('/api/v1/ledger/locations', asSupervisor)).json()) as { id: string; code: string }[]).find((l) => l.code === code)!.id;
const stationIdOf = async (page: Page, code: string) =>
  ((await (await page.request.get('/api/v1/production/stations', asSupervisor)).json()) as { id: string; code: string }[]).find((s) => s.code === code)!.id;
/** The next production report the page sends. */
const nextReport = (page: Page) =>
  page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/api/v1/production/reports'));
const lotsOf = async (page: Page) => (await (await page.request.get('/api/v1/inventory/lots', asSupervisor)).json()) as { id: string }[];

test('planner, warehouse, operator and supervisor drive the two-order story, with live updates between tabs', async ({ context }) => {
  test.setTimeout(90_000);
  const planner = await context.newPage();
  const warehouse = await context.newPage();
  const station = await context.newPage();
  await planner.goto('/');
  await warehouse.goto('/');
  await station.goto('/');
  await warehouse.getByLabel('Role').selectOption('warehouse');
  await station.getByLabel('Role').selectOption('operator');
  for (const page of [planner, warehouse, station]) await expect(page.getByTestId('live-status')).toHaveText('live');

  // Step 1: intake in the warehouse tab reaches the planner's lot list live.
  const before = new Set((await lotsOf(warehouse)).map((lot) => lot.id));
  await warehouse.getByRole('button', { name: 'Record intake' }).click();
  await expect.poll(async () => (await lotsOf(warehouse)).filter((lot) => !before.has(lot.id)).length).toBe(1);
  const lotId = (await lotsOf(warehouse)).find((lot) => !before.has(lot.id))!.id;
  await expect(planner.locator(`select:has(option[value="${lotId}"])`)).toHaveCount(1);

  // Step 2: the planner imports the two orders and approves them.
  const orders = planner.getByRole('region', { name: 'Orders' });
  const pendingBefore = await orders.getByRole('button', { name: 'Approve', exact: true }).count();
  await planner.getByRole('button', { name: 'Import demo orders' }).click();
  await expect(orders.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(pendingBefore + 2);
  const imported = await orders.locator('tr', { has: planner.getByRole('button', { name: 'Approve', exact: true }) }).locator('td:first-child').allTextContents();
  const [panels, blanks] = [imported.find((id) => id.startsWith('O-101'))!, imported.find((id) => id.startsWith('O-102'))!];
  for (const order of [panels, blanks]) {
    await orders.locator(`tr[data-order="${order}"]`).getByRole('button', { name: 'Approve', exact: true }).click();
    await expect(orders.locator(`tr[data-order="${order}"]`)).toContainText('accepted');
  }

  // Step 3: a job for both orders from the new lot; the precomputed layout is released.
  await planner.getByLabel('Lot').selectOption(lotId);
  await planner.getByLabel('Cutting profile').selectOption({ index: 0 });
  await planner.getByLabel(new RegExp(`^${panels} `)).selectOption('cut-fold');
  await planner.getByLabel(new RegExp(`^${blanks} `)).selectOption('cut');
  await planner.getByRole('button', { name: 'Create cutting job' }).click();
  const job = planner.getByRole('region', { name: /^Cutting job / });
  await expect(job.locator('tr[data-source="precomputed"]')).toContainText('2');
  await job.locator('tr[data-source="precomputed"]').getByRole('button', { name: 'Release' }).click();
  await expect(job).toContainText('Reservation: reserved');
  const jobName = ((await job.getByRole('heading').first().textContent()) ?? '').match(/Job (\w+)/)![1]!;

  // The operator's tab, open since before the job existed, asks for a station first, then lists the
  // job. The browser remembers the station, for every tab.
  await expect(station.getByText("Pick the station you're working at")).toBeVisible();
  await expect(station.getByLabel('Station', { exact: true })).toHaveValue('');
  await expect(station.getByRole('region', { name: 'Released jobs' })).toHaveCount(0);
  await expect(station.getByRole('region', { name: 'Inbox' })).toHaveCount(0);
  await expect(station.getByRole('button', { name: /^(Job|Report|Acknowledge)/ })).toHaveCount(0);
  await station.getByLabel('Station', { exact: true }).selectOption('guillotine');
  await expect(station.getByRole('button', { name: `Job ${jobName}` })).toBeVisible();
  await station.close();

  // Step 4: the warehouse sees the release live, issues the sheets and receives them.
  const released = warehouse.getByRole('region', { name: 'Released jobs' }).locator('li', { hasText: `Job ${jobName}` });
  await expect(released).toContainText('2 sheets, reservation active');
  await released.getByRole('button', { name: 'Issue to guillotine' }).click();
  await expect(released).toContainText('reservation issued');
  await expect(released.getByRole('button', { name: 'Issue to guillotine' })).toHaveCount(0);
  const transfer = warehouse.getByRole('region', { name: 'Transfers' }).locator('tr', { hasText: 'guillotine-in' }).filter({ hasText: '0 / 2' });
  await transfer.first().getByRole('button', { name: 'Receive' }).click();
  await expect(warehouse.getByRole('region', { name: 'Balances' }).locator('tr[data-location="guillotine-in"]').first()).toBeVisible();

  // Step 5: the operator, at the guillotine, reports the cut as planned. Folding offers no cut.
  const guillotineOut = await locationIdOf(warehouse, 'guillotine-out');
  const outBefore = new Set((await balancesAt(warehouse, guillotineOut)).map((balance) => balance.itemId));
  await planner.getByLabel('Role').selectOption('operator');
  const stationPicker = planner.getByLabel('Station', { exact: true });
  await stationPicker.selectOption('guillotine');
  await planner.reload();
  await expect(planner.getByTestId('live-status')).toHaveText('live');
  await planner.getByLabel('Role').selectOption('operator');
  await expect(stationPicker).toHaveValue('guillotine');
  await planner.getByRole('button', { name: `Job ${jobName}` }).click();
  const machines = planner.getByRole('region', { name: `Job ${jobName} at the machines` });
  await expect(machines.getByRole('button', { name: /Report cut/ })).toHaveCount(1);
  await stationPicker.selectOption('folding');
  await expect(machines.getByRole('button', { name: /Report cut/ })).toHaveCount(0);
  await stationPicker.selectOption('guillotine');
  const cutReport = nextReport(planner);
  await machines.getByRole('button', { name: /Report cut/ }).click();
  expect((await cutReport).postDataJSON()).toMatchObject({ operation: 'cut', stationId: await stationIdOf(planner, 'guillotine') });
  await expect(machines.locator('li[data-state="cut"]')).toHaveCount(2);
  await expect(machines.getByRole('button', { name: 'Report fold' })).toHaveCount(0);
  await stationPicker.selectOption('folding');
  await expect(machines.getByRole('button', { name: 'Report fold' })).toHaveCount(1);
  await stationPicker.selectOption('guillotine');

  // Release B: after the cut, the upstream system sends O-101 revision 2 (8 → 6). It waits for
  // approval beside the order, and the planner's inbox shows the alert live.
  await planner.getByLabel('Role').selectOption('planner');
  const inbox = planner.getByRole('region', { name: 'Inbox' });
  await planner.getByRole('button', { name: 'Upstream system sends revision (O-101: 8 → 6)' }).click();
  await expect(inbox.locator('li[data-kind="order-revision-pending"]', { hasText: panels })).toContainText(
    `${panels} revision 2 awaits approval: 8 → 6, already in production`,
  );
  await expect(orders.locator(`tr[data-order="${panels}"]`)).toContainText('revision 2 pending: 8 → 6');
  await expect(planner.getByRole('button', { name: 'Upstream system sends revision (O-101: 8 → 6)' })).toBeDisabled();

  // The order approver accepts it: O-101 is in production, so the planner gets an exception task,
  // and Dana claims it before acting.
  await orders.locator(`tr[data-order="${panels}"]`).getByRole('button', { name: 'Approve revision' }).click();
  await expect(orders.locator(`tr[data-order="${panels}"]`)).toContainText('500×500 × 6');
  const exception = inbox.locator('li[data-kind="order-revision-exception"]', { hasText: panels });
  await expect(exception).toContainText(`${panels} revision 2 is approved while in production: 8 → 6`);
  await exception.getByRole('button', { name: 'Claim' }).click();
  await expect(exception).toContainText('claimed by Dana (planner)');
  await expect(planner.getByRole('button', { name: 'Upstream system sends revision (O-101: 8 → 6)' })).toBeDisabled();
  // The exception's detail shows what happened to the order so far.
  await exception.getByText('Order timeline').click();
  const exceptionTimeline = exception.getByRole('list', { name: 'Order timeline' });
  await expect(exceptionTimeline).toContainText('Revision 2 approved, already in production: 8 → 6');
  await expect(exceptionTimeline.locator('li[data-type="TaskClaimed"][data-role="planner"]')).toContainText('Dana claimed the revision exception');

  // Step 6: the warehouse moves the 8 panels to folding, and the operator folds them.
  const panelsItem = (await balancesAt(warehouse, guillotineOut)).find((balance) => !outBefore.has(balance.itemId) && balance.quantity === 8)!.itemId;
  // The cut parts land at the guillotine's output in the warehouse tab, live.
  await expect(
    warehouse.getByRole('region', { name: 'Balances' }).locator('tr[data-location="guillotine-out"]', { hasText: `parts ${panelsItem.slice(0, 8)}` }),
  ).toContainText('8 pieces');
  const moveForm = warehouse.getByRole('group', { name: 'Move stock' });
  await moveForm.getByRole('combobox', { name: 'Stock to move' }).selectOption({ label: `parts ${panelsItem.slice(0, 8)} at guillotine-out (8)` });
  await moveForm.getByRole('combobox', { name: 'Destination' }).selectOption({ label: 'folding-in' });
  await moveForm.getByRole('button', { name: 'Dispatch' }).click();
  const toFolding = warehouse.getByRole('region', { name: 'Transfers' }).locator('tr', { hasText: 'folding-in' }).filter({ hasText: '0 / 8' });
  await toFolding.first().getByRole('button', { name: 'Receive' }).click();
  await expect(
    warehouse.getByRole('region', { name: 'Balances' }).locator('tr[data-location="folding-in"]', { hasText: `parts ${panelsItem.slice(0, 8)}` }),
  ).toContainText('8 pieces');

  // Release B: the planner's claimed exception proposes work order revision 2. Releasing it splits
  // the 8 at folding into 6 that continue and 2 held as surplus, and resolves the exception.
  const proposal = exception.getByTestId('work-order-revision-proposal');
  await expect(proposal).toContainText('Proposed work order revision 2: 8 → 6. At folding-in, split 8: 6 continue, 2 held as surplus.');
  await proposal.getByRole('button', { name: 'Release revision 2' }).click();
  await expect(exception).toHaveCount(0);
  await expect(inbox.locator('li[data-kind="surplus-decision"]', { hasText: panels })).toContainText('2 surplus parts held at folding-in');

  // The supervisor, in the warehouse's tab, watches the open tasks of every role and how long each has waited.
  await warehouse.getByLabel('Role').selectOption('supervisor');
  const openTasks = warehouse.getByRole('region', { name: 'Open tasks' });
  await expect(openTasks.locator('tr[data-kind="revision-acknowledgment"]')).toContainText(/operator\s*unclaimed\s*\d+ s/);
  await expect(openTasks.locator('tr[data-kind="surplus-decision"]')).toContainText('planner');

  // The guillotine's inbox doesn't show folding's changed instructions. Folding's does, and Sam
  // acknowledges them before folding the 6.
  const guillotineId = await stationIdOf(planner, 'guillotine');
  const guillotineInbox = planner.waitForResponse((response) => response.url().endsWith(`/coordination/inbox?role=operator&stationId=${guillotineId}`) && response.ok());
  await planner.getByLabel('Role').selectOption('operator');
  await guillotineInbox;
  const notice = planner.getByRole('region', { name: 'Inbox' }).locator('li[data-kind="revision-acknowledgment"]', { hasText: panels });
  await expect(stationPicker).toHaveValue('guillotine');
  await expect(planner.getByRole('region', { name: 'Inbox' }).locator('ul, p').first()).toBeVisible();
  await expect(notice).toHaveCount(0);
  await stationPicker.selectOption('folding');
  await expect(notice).toContainText(`${panels}: work order revision 2, 8 → 6. At folding-in, continue with 6; hold 2 as surplus.`);
  await planner.getByRole('button', { name: `Job ${jobName}` }).click();
  await expect(machines).toContainText('2 parts, cut · surplus, held for the planner');
  await expect(machines).toContainText('8 parts, cut · split by a work order revision');
  await expect(machines.getByRole('button', { name: 'Report fold' })).toHaveCount(1);
  await machines.getByRole('button', { name: 'Report fold' }).click();
  await expect(machines.getByRole('alert')).toContainText('acknowledges the changed instructions');
  await notice.getByRole('button', { name: 'Acknowledge' }).click();
  await expect(notice).toHaveCount(0);
  await expect(openTasks.locator('tr[data-kind="revision-acknowledgment"]')).toHaveCount(0);
  const foldReport = nextReport(planner);
  await machines.getByRole('button', { name: 'Report fold' }).click();
  expect((await foldReport).postDataJSON()).toMatchObject({ operation: 'fold', stationId: await stationIdOf(planner, 'folding') });
  await expect(machines.locator('li[data-state="folded"]')).toHaveCount(1);
  await expect(machines).toContainText('6 parts, folded');
  await expect(machines.getByRole('button', { name: 'Report fold' })).toHaveCount(0);

  // Dana claims the surplus task and keeps the 2 panels as general stock: out of O-101's demand,
  // still at folding, still traced to their sheets.
  await planner.getByLabel('Role').selectOption('planner');
  const surplusTask = inbox.locator('li[data-kind="surplus-decision"]', { hasText: panels });
  await surplusTask.getByRole('button', { name: 'Claim' }).click();
  await expect(surplusTask).toContainText('claimed by Dana (planner)');
  await surplusTask.getByRole('button', { name: 'Keep as general stock' }).click();
  await expect(surplusTask).toHaveCount(0);
  await expect(openTasks).toContainText('No open tasks.');

  // Step 7: the supervisor traces an order back to its lot.
  await planner.getByLabel('Role').selectOption('supervisor');
  await planner.locator(`tr[data-order="${panels}"]`).getByRole('button', { name: 'Trace' }).click();
  await expect(planner.getByRole('region', { name: `Lineage of ${panels}` })).toContainText('6 parts folded, at folding-out (6)');
  await expect(planner.getByRole('region', { name: `Lineage of ${panels}` })).toContainText('2 parts cut, surplus kept as general stock, at folding-in (2)');
  await expect(planner.getByRole('region', { name: `Lineage of ${panels}` })).toContainText('cut from 2 sheets of lot');
  // Its timeline answers what happened to the two extra panels, each step with its role.
  const timeline = planner.getByRole('region', { name: `Lineage of ${panels}` }).getByRole('list', { name: 'Order timeline' });
  await expect(timeline.locator('li[data-type="WorkOrderRevisionReleased"]')).toContainText('planner');
  await expect(timeline.locator('li[data-type="WorkOrderRevisionReleased"]')).toContainText('8 → 6, 2 parts split off as surplus');
  await expect(timeline.locator('li[data-role="operator"]', { hasText: 'Changed instructions acknowledged' })).toHaveCount(1);
  await expect(timeline.locator('li[data-type="SurplusDecided"]')).toContainText('2 surplus parts kept as general stock');
});

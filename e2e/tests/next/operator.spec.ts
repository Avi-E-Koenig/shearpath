// The Operator view on web-next (#213), in demo mode: what the operator does in the demo story
// (steps 5 and 6, and release B's changed instructions), through the same names and test ids as
// the Vue view's specs. The other roles' steps go through the api (plant-setup.ts). The demo
// workspace is shared, so each test finds its own job and parts by their ids.
import { expect, type Page, test } from '@playwright/test';
import { call, itemsAt, moveParts, newPartsAt, releasedAndIssued, stationIdOf } from './plant-setup.ts';

test.describe.configure({ mode: 'serial' });

/** The next production report the page sends. */
const nextReport = (page: Page) => page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/api/v1/production/reports'));

test.beforeEach(async ({ page }) => {
  await page.goto('/operator');
  await expect(page.getByTestId('live-status')).toHaveText('live');
});

test('the operator picks their station first, and the browser remembers it', async ({ page }) => {
  const station = page.getByLabel('Station', { exact: true });
  await expect(page.getByText("Pick the station you're working at")).toBeVisible();
  await expect(station).toHaveValue('');
  await expect(page.getByRole('region', { name: 'Released jobs' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Inbox' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^(Job|Report|Acknowledge)/ })).toHaveCount(0);

  await station.selectOption('guillotine');
  await expect(page.getByRole('region', { name: 'Released jobs' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Inbox' })).toBeVisible();
  await page.reload();
  await expect(station).toHaveValue('guillotine');
  await expect(page.getByRole('region', { name: 'Released jobs' })).toBeVisible();
});

test('the guillotine reports the cut as planned, and folding folds what its route folds', async ({ page }) => {
  const { job } = await releasedAndIssued(page);
  const jobName = job.id.slice(0, 8);
  const station = page.getByLabel('Station', { exact: true });
  await station.selectOption('guillotine');
  await page.getByRole('button', { name: `Job ${jobName}` }).click();
  const machines = page.getByRole('region', { name: `Job ${jobName} at the machines` });
  await expect(machines.getByRole('row')).toHaveCount(3);
  await expect(machines).toContainText('Not cut yet.');

  // Folding performs no cut.
  await expect(machines.getByRole('button', { name: 'Report cut (2 sheets)' })).toHaveCount(1);
  await station.selectOption('folding');
  await expect(machines.getByRole('button', { name: /Report cut/ })).toHaveCount(0);
  await station.selectOption('guillotine');

  const outBefore = await itemsAt(page, 'guillotine-out');
  const cut = nextReport(page);
  await machines.getByRole('button', { name: /Report cut/ }).click();
  expect((await cut).postDataJSON()).toMatchObject({ operation: 'cut', cuttingJobId: job.id, stationId: await stationIdOf(page, 'guillotine'), sheetsConsumed: 2 });
  await expect(machines.locator('li[data-state="cut"]')).toHaveCount(2);
  await expect(machines.getByRole('button', { name: /Report cut/ })).toHaveCount(0);
  await expect(machines.getByRole('button', { name: 'Report fold' })).toHaveCount(0);

  // The warehouse moves the 8 panels to folding; folding folds them. The 6 blanks' route has no fold.
  const panels = await newPartsAt(page, 'guillotine-out', outBefore, 8);
  await moveParts(page, panels, 'guillotine-out', 'folding-in', 8);
  await station.selectOption('folding');
  await expect(machines.getByRole('button', { name: 'Report fold' })).toHaveCount(1);
  const fold = nextReport(page);
  await machines.getByRole('button', { name: 'Report fold' }).click();
  expect((await fold).postDataJSON()).toMatchObject({ operation: 'fold', stationId: await stationIdOf(page, 'folding'), quantity: 8 });
  await expect(machines.locator('li[data-state="folded"]')).toContainText('8 parts, folded');
  await expect(machines.getByRole('button', { name: 'Report fold' })).toHaveCount(0);
});

test('changed instructions: folding acknowledges the work order revision before folding the 6', async ({ page }) => {
  const { job, panels, panelsItem, orderIds } = await releasedAndIssued(page);
  const jobName = job.id.slice(0, 8);
  const station = page.getByLabel('Station', { exact: true });
  const outBefore = await itemsAt(page, 'guillotine-out');
  await station.selectOption('guillotine');
  await page.getByRole('button', { name: `Job ${jobName}` }).click();
  const machines = page.getByRole('region', { name: `Job ${jobName} at the machines` });
  await machines.getByRole('button', { name: /Report cut/ }).click();
  await expect(machines.locator('li[data-state="cut"]')).toHaveCount(2);
  const panelParts = await newPartsAt(page, 'guillotine-out', outBefore, 8);
  await moveParts(page, panelParts, 'guillotine-out', 'folding-in', 8);

  // As the planner, through the api: O-101 revision 2 (8 → 6) is approved mid-production, its
  // exception claimed, and work order revision 2 released, splitting the 8 at folding.
  const order = (await call<{ id: string; sourceOrderId: string; sourceSystem: string; customer: string; items: { sourceLineId: string; material: string; thicknessMm: number; widthMm: number; lengthMm: number; rotationAllowed: boolean }[] }[]>(page, 'get', '/ordering/orders', 'planner')).find((found) => found.id === orderIds[0])!;
  await call(page, 'post', '/ordering/imports', 'planner', {
    sourceSystem: order.sourceSystem,
    orders: [
      {
        sourceOrderId: order.sourceOrderId,
        sourceRevision: '2',
        customer: order.customer,
        items: order.items.map((item) => ({ sourceLineId: item.sourceLineId, material: item.material, thickness: item.thicknessMm, width: item.widthMm, length: item.lengthMm, unit: 'mm', quantity: 6, rotationAllowed: item.rotationAllowed })),
      },
    ],
  });
  await call(page, 'post', `/ordering/orders/${order.id}/revisions/2/approve`, 'planner', {});
  let taskId: string | undefined;
  await expect
    .poll(async () => {
      const inbox = await call<{ tasks: { id: string; kind: string; subject: { id: string } }[] }>(page, 'get', '/coordination/inbox?role=planner', 'planner');
      taskId = inbox.tasks.find((task) => task.kind === 'order-revision-exception' && task.subject.id === order.id)?.id;
      return Boolean(taskId);
    })
    .toBe(true);
  await call(page, 'post', `/coordination/tasks/${taskId}/claim`, 'planner', {});
  await call(page, 'post', '/planning/work-order-revisions', 'planner', { orderItemId: panelsItem, quantity: 6 });

  // The guillotine's inbox doesn't show folding's changed instructions; folding's does, live.
  const inbox = page.getByRole('region', { name: 'Inbox' });
  const notice = inbox.locator('li[data-kind="revision-acknowledgment"]', { hasText: panels });
  await expect(inbox.locator('ul, p').first()).toBeVisible();
  await expect(notice).toHaveCount(0);
  await station.selectOption('folding');
  await expect(notice).toContainText(`${panels}: work order revision 2, 8 → 6. At folding-in, continue with 6; hold 2 as surplus.`);
  await page.getByRole('button', { name: `Job ${jobName}` }).click();
  await expect(machines).toContainText('2 parts, cut · surplus, held for the planner');
  await expect(machines).toContainText('8 parts, cut · split by a work order revision');

  // Folding before acknowledging is refused beside the job; acknowledged, the 6 fold.
  await expect(machines.getByRole('button', { name: 'Report fold' })).toHaveCount(1);
  await machines.getByRole('button', { name: 'Report fold' }).click();
  await expect(machines.getByRole('alert')).toContainText('acknowledges the changed instructions');
  await notice.getByRole('button', { name: 'Acknowledge' }).click();
  await expect(notice).toHaveCount(0);
  const fold = nextReport(page);
  await machines.getByRole('button', { name: 'Report fold' }).click();
  expect((await fold).postDataJSON()).toMatchObject({ operation: 'fold', stationId: await stationIdOf(page, 'folding'), quantity: 6 });
  await expect(machines.locator('li[data-state="folded"]')).toHaveCount(1);
  await expect(machines).toContainText('6 parts, folded');
  await expect(machines.getByRole('button', { name: 'Report fold' })).toHaveCount(0);

  // Settle the surplus as the planner, so nothing is left open for the next spec.
  const surplus = (await call<{ tasks: { id: string; kind: string; subject: { id: string }; title: string }[] }>(page, 'get', '/coordination/inbox?role=planner', 'planner')).tasks.find(
    (task) => task.kind === 'surplus-decision' && task.title.includes(panels),
  );
  if (surplus) {
    await call(page, 'post', `/coordination/tasks/${surplus.id}/claim`, 'planner', {});
    await call(page, 'post', `/production/surplus-groups/${surplus.subject.id}/decision`, 'planner', { disposition: 'general_stock' });
  }
});

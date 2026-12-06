// The long lists on a phone (#254), in demo mode: below `sm`, open tasks, balances and transfers
// show each row as a card of labelled fields with its actions as buttons, live, and nothing on the
// page scrolls sideways. Every other role's step goes through the api (plant-setup.ts).
import { expect, type Page, test } from '@playwright/test';
import { cards, searchGrid } from '../grids.ts';
import { call, locationIdOf, releasedAndIssued, reportCut, reviseMidProduction, revisionTasks } from './plant-setup.ts';

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 390, height: 844 } });

/** Nothing on the page is wider than the phone. */
async function expectNoSidewaysScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const wide = await page.locator('section').evaluateAll((sections) => sections.filter((section) => section.scrollWidth > section.clientWidth).map((section) => section.getAttribute('aria-labelledby') ?? section.getAttribute('aria-label')));
  expect(wide).toEqual([]);
}

test('on a phone, transfers, balances and open tasks are cards, live, with their actions', async ({ page }) => {
  // The demo session comes with the page.
  await page.goto('/warehouse');
  await expect(page.getByTestId('live-status')).toHaveText('live');
  const { job, orderIds, panelsItem } = await releasedAndIssued(page);
  const parts = await reportCut(page, job);
  const { transferId } = await call<{ transferId: string }>(page, 'post', '/ledger/transfers', 'warehouse', {
    itemId: parts.panels,
    fromLocationId: await locationIdOf(page, 'guillotine-out'),
    toLocationId: await locationIdOf(page, 'folding-in'),
    quantity: 8,
  });
  await call(page, 'post', `/ledger/transfers/${transferId}/dispatch`, 'warehouse', {});

  // The warehouse: the transfer is a card, live, received with its button; no grid on a phone.
  const transfers = page.getByRole('region', { name: 'Transfers' });
  await expect(transfers.getByRole('list', { name: 'Transfers' })).toBeVisible();
  await expect(transfers.getByRole('grid')).toHaveCount(0);
  const inTransit = cards(transfers, 'guillotine-out', 'folding-in', '0 / 8', 'in transit');
  await expect(inTransit.first()).toContainText('From');
  const arrived = cards(transfers, 'guillotine-out', 'folding-in', '8 / 8', 'arrived');
  const arrivedBefore = await arrived.count();
  await inTransit.first().getByRole('button', { name: 'Receive' }).click();
  await expect(arrived).toHaveCount(arrivedBefore + 1);

  // Balances, live: the received panels' card, found with the search.
  const balances = page.getByRole('region', { name: 'Balances' });
  await expect(balances.getByRole('grid')).toHaveCount(0);
  const name = `parts ${parts.panels.slice(0, 8)}`;
  await searchGrid(balances, name);
  await expect(cards(balances, name, 'folding-in', '8 pieces')).toHaveCount(1);
  await expect(cards(balances, name, 'guillotine-out')).toHaveCount(0);
  await expectNoSidewaysScroll(page);

  // The supervisor: the revision's tasks are cards, and a claim shows on them live.
  const panels = await reviseMidProduction(page, orderIds[0]!, panelsItem);
  await page.goto('/supervisor');
  await expect(page.getByTestId('live-status')).toHaveText('live');
  const openTasks = page.getByRole('region', { name: 'Open tasks' });
  await expect(openTasks.getByRole('table')).toHaveCount(0);
  const acknowledgment = openTasks.getByRole('list', { name: 'Open tasks' }).locator('li[data-kind="revision-acknowledgment"]', { hasText: panels });
  const surplus = openTasks.locator('li[data-kind="surplus-decision"]', { hasText: panels });
  await expect(acknowledgment).toContainText(/For\s*operator\s*Owner\s*unclaimed\s*Waiting\s*\d+ s/);
  await expect(surplus).toHaveAttribute('data-state', 'open');
  const tasks = await revisionTasks(page, panels);
  await call(page, 'post', `/coordination/tasks/${tasks.surplus!.id}/claim`, 'planner', {});
  await expect(surplus).toContainText('Dana (claimed)');
  await expect(surplus).toHaveAttribute('data-state', 'claimed');
  await expectNoSidewaysScroll(page);

  // Settled, so the shared demo workspace keeps nothing open: the cards leave.
  await call(page, 'post', `/coordination/tasks/${tasks.acknowledgment!.id}/acknowledge`, 'operator', {});
  await call(page, 'post', `/production/surplus-groups/${tasks.surplus!.subject.id}/decision`, 'planner', { disposition: 'general_stock' });
  await expect(acknowledgment).toHaveCount(0);
  await expect(surplus).toHaveCount(0);
});

test('on a tablet, the lists stay a grid and a table', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto('/warehouse');
  await expect(page.getByTestId('live-status')).toHaveText('live');
  await expect(page.getByRole('region', { name: 'Balances' }).getByRole('grid')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Balances' }).getByRole('list', { name: 'Balances' })).toHaveCount(0);
});

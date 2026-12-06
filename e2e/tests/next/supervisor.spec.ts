// The Supervisor view on web-next (#214), in demo mode: what the supervisor does in the demo story
// (step 7, and release B's open tasks), through the same names and test ids as the Vue view's
// specs. Every other role's step goes through the api (plant-setup.ts). The demo workspace is
// shared, so each test finds its own orders and tasks by their ids.
import { expect, test } from '@playwright/test';
import { gridRows, searchGrid } from '../grids.ts';
import { call, moveParts, releasedAndIssued, reportCut, reviseMidProduction, revisionTasks, stationIdOf } from './plant-setup.ts';

test.describe.configure({ mode: 'serial' });

test.beforeEach(async ({ page }) => {
  await page.goto('/supervisor');
  await expect(page.getByTestId('live-status')).toHaveText('live');
});

test('the supervisor watches open tasks live, who owns each and how long it has waited', async ({ page }) => {
  const { job, orderIds, panelsItem } = await releasedAndIssued(page);
  const parts = await reportCut(page, job);
  await moveParts(page, parts.panels, 'guillotine-out', 'folding-in', 8);
  const panels = await reviseMidProduction(page, orderIds[0]!, panelsItem);

  // Folding's changed instructions and the planner's surplus decision arrive live, unclaimed.
  const openTasks = page.getByRole('region', { name: 'Open tasks' });
  const acknowledgment = openTasks.locator('tr[data-kind="revision-acknowledgment"]', { hasText: panels });
  const surplus = openTasks.locator('tr[data-kind="surplus-decision"]', { hasText: panels });
  await expect(acknowledgment).toContainText(/operator\s*unclaimed\s*\d+ s/);
  await expect(surplus).toContainText(/planner\s*unclaimed/);
  await expect(surplus).toHaveAttribute('data-state', 'open');

  // The waiting time ticks on its own.
  const waiting = acknowledgment.locator('td').last();
  const first = await waiting.textContent();
  await expect(waiting).not.toHaveText(first!, { timeout: 3000 });

  // Claimed, a task shows its owner; settled, it leaves the table.
  const tasks = await revisionTasks(page, panels);
  await call(page, 'post', `/coordination/tasks/${tasks.surplus!.id}/claim`, 'planner', {});
  await expect(surplus).toContainText('Dana (claimed)');
  await expect(surplus).toHaveAttribute('data-state', 'claimed');
  await call(page, 'post', `/coordination/tasks/${tasks.acknowledgment!.id}/acknowledge`, 'operator', {});
  await expect(acknowledgment).toHaveCount(0);
  await call(page, 'post', `/production/surplus-groups/${tasks.surplus!.subject.id}/decision`, 'planner', { disposition: 'general_stock' });
  await expect(surplus).toHaveCount(0);
});

test('the supervisor traces an order back to its lot, with its surplus and timeline', async ({ page }) => {
  const { job, orderIds, panelsItem, panels: sourceOrderId } = await releasedAndIssued(page);
  const orders = page.getByRole('region', { name: 'Orders' });
  const row = orders.locator(`tr[data-order="${sourceOrderId}"]`);
  await expect(row).toContainText('accepted');

  // Before the cut, the lineage has nothing made yet.
  await row.getByRole('button', { name: 'Trace' }).click();
  const lineage = page.getByRole('region', { name: `Lineage of ${sourceOrderId}` });
  await expect(lineage).toContainText('Line O-101-1 (8 ordered)');
  await expect(lineage).toContainText('Nothing made yet.');

  // Cut, revised mid-production, the 6 folded and the 2 surplus kept: traced again, it all shows.
  const parts = await reportCut(page, job);
  await moveParts(page, parts.panels, 'guillotine-out', 'folding-in', 8);
  const panels = await reviseMidProduction(page, orderIds[0]!, panelsItem);
  const tasks = await revisionTasks(page, panels);
  await call(page, 'post', `/coordination/tasks/${tasks.acknowledgment!.id}/acknowledge`, 'operator', {});
  const folding = await stationIdOf(page, 'folding');
  const groups = (await call<{ items: { partGroups: { partGroupId: string; pieces: number; state: string; surplus: boolean; madeFrom?: string }[] }[] }>(
    page,
    'get',
    `/production/lineage?order=${encodeURIComponent(panels)}&sourceSystem=fictional-erp`,
    'supervisor',
  )).items[0]!.partGroups;
  const continuing = groups.find((group) => group.pieces === 6 && !group.surplus && group.state === 'cut')!;
  await call(page, 'post', '/production/reports', 'operator', { operation: 'fold', partGroupId: continuing.partGroupId, stationId: folding, quantity: 6 });
  await call(page, 'post', `/coordination/tasks/${tasks.surplus!.id}/claim`, 'planner', {});
  await call(page, 'post', `/production/surplus-groups/${tasks.surplus!.subject.id}/decision`, 'planner', { disposition: 'general_stock' });

  await row.getByRole('button', { name: 'Trace' }).click();
  await expect(lineage).toContainText('6 parts folded, at folding-out (6)');
  await expect(lineage).toContainText('2 parts cut, surplus kept as general stock, at folding-in (2)');
  await expect(lineage).toContainText('cut from 2 sheets of lot');
  const timeline = lineage.getByRole('list', { name: 'Order timeline' });
  await expect(timeline.locator('li[data-type="WorkOrderRevisionReleased"]')).toContainText('8 → 6, 2 parts split off as surplus');
  await expect(timeline.locator('li[data-role="operator"]', { hasText: 'Changed instructions acknowledged' })).toHaveCount(1);
  await expect(timeline.locator('li[data-type="SurplusDecided"]')).toContainText('2 surplus parts kept as general stock');

  // Stock, live: the folded panels at folding's output.
  const balances = page.getByRole('region', { name: 'Balances' });
  await searchGrid(balances, 'folding-out');
  await expect(gridRows(balances, 'folding-out').first()).toBeVisible();
});

test('an order not accepted has no trace', async ({ page }) => {
  const run = `S${Date.now().toString(36).toUpperCase()}`;
  const imported = await call(page, 'post', '/ordering/imports', 'planner', {
    sourceSystem: 'fictional-erp',
    orders: [{ sourceOrderId: `O-900-${run}`, sourceRevision: '1', customer: 'Fictional Fabrication Ltd', items: [{ sourceLineId: 'O-900-1', material: 'aluminium', thickness: 2, width: 200, length: 200, unit: 'mm', quantity: 1, rotationAllowed: true }] }],
  });
  const orderId = (imported.records as { orderId: string }[])[0]!.orderId;
  const row = page.getByRole('region', { name: 'Orders' }).locator(`tr[data-order="O-900-${run}"]`);
  await expect(row).toContainText('pending approval');
  await expect(row.getByRole('button', { name: 'Trace' })).toHaveCount(0);
  // Rejected, so nothing is left awaiting approval for the demo story to take for its own.
  await call(page, 'post', `/ordering/orders/${orderId}/reject`, 'planner', {});
  await expect(row).toContainText('rejected');
  await expect(row.getByRole('button', { name: 'Trace' })).toHaveCount(0);
});

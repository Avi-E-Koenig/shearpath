import type { Locator } from '@playwright/test';

/**
 * The rows of the grid in `scope` (balances, transfers: #253) with a cell reading exactly each of
 * `cells`, by the grid's row and cell roles.
 */
export function gridRows(scope: Locator, ...cells: string[]): Locator {
  let rows = scope.getByRole('row');
  for (const cell of cells) rows = rows.filter({ has: scope.page().getByRole('gridcell', { name: cell, exact: true }) });
  return rows;
}

/**
 * Narrows the grid in `scope` to the rows matching every word of `text`, with its search: a grid
 * shows a page at a time, and the shared demo workspace's lists grow with every run.
 */
export async function searchGrid(scope: Locator, text: string): Promise<void> {
  await scope.getByRole('searchbox').fill(text);
}

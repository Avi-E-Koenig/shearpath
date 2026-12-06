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

const exactly = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);

/**
 * On a phone (#254), the cards of the list in `scope` with a field reading exactly each of
 * `fields`: the list's rows as cards, each field a definition.
 */
export function cards(scope: Locator, ...fields: string[]): Locator {
  let found = scope.getByRole('listitem');
  for (const field of fields) found = found.filter({ has: scope.page().locator('dd', { hasText: exactly(field) }) });
  return found;
}

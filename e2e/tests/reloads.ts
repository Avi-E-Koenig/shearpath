import type { Page } from '@playwright/test';

/**
 * Does something after which the app calls `window.location.reload()` (sign-in, choosing a
 * password, picking or switching a workspace, signing out), and returns once the reloaded page has
 * loaded (#203). Without it, the next `goto` can be cut off by the reload ("interrupted by another
 * navigation"), and the next assertion can pass on the page the reload is about to replace.
 * Only for an action that does reload: one that is refused never fires `load`.
 */
export async function reloadingAfter(page: Page, action: () => Promise<unknown>): Promise<void> {
  const loaded = page.waitForEvent('load');
  await action();
  await loaded;
}

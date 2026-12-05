import type { Locator, Page } from '@playwright/test';

/**
 * The app's own alerts in `scope` (a refusal beside an action), by role as a person meets them.
 * Next.js (web-next, ADR 0023) also keeps an empty role=alert in its route announcer
 * (`next-route-announcer`), which isn't the app's: this leaves it out, so a page-wide lookup finds
 * the same one alert on web and on web-next (#209).
 */
export function appAlert(scope: Page | Locator): Locator {
  return scope.getByRole('alert').and(scope.locator(':not(next-route-announcer *)'));
}

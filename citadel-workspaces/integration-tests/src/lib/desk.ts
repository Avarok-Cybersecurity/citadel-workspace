/** The Desktop of a place, and the apps opened on it from Start. */
import { expect, type Locator, type Page } from '@playwright/test';
import { navigateToOffice } from './group-chat.js';

export async function opensTheDesktop(page: Page, username: string, place: string): Promise<void> {
  expect(await navigateToOffice(page, username, place), `${username} should reach "${place}"`).toBe(true);
  await page.getByTestId('node-tab-add').click();
  await expect(page.getByTestId('desktop')).toBeVisible({ timeout: 30_000 });
}

/** What Start can open: an app by its id, or a window of the desktop's own. */
export type Startable = { readonly appId: string } | { readonly own: 'task-manager' };

/** Start, All apps, then `what`. */
export async function opensFromStart(page: Page, what: Startable): Promise<void> {
  await page.getByTestId('desk-start').click();
  await page.getByTestId('desk-menu-all-apps').click();
  const tile: Locator = page.locator('appId' in what ? `[data-testid="launcher-app"][data-app-id="${what.appId}"]` : `[data-testid="launcher-app"][data-kind="${what.own}"]`);
  await tile.click({ timeout: 60_000 });
}

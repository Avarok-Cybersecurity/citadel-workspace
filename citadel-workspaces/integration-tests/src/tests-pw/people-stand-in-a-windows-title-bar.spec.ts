/**
 * Two people open one app on the Desktop of one space: each sees the other in that window's title
 * bar, by name, and no longer once the other closes the window. The Calendar is the app: this
 * stack's server provisions it for the whole workspace (scripts/ci-stack.sh), and who is in a
 * window belongs to the window, so it need not be started, only opened.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import { adminMemberTest } from '../fixtures/multi-user.fixture.js';
import { createOffice, navigateToOffice } from '../lib/index.js';

const OFFICE: string = `Windows ${Date.now()}`;
/** Said at once by who opens the window, and answered within seconds; the rest is for a busy runner. */
const SEEN_MS: number = 45_000;

const calendar = (page: Page): Locator => page.getByRole('dialog', { name: 'Calendar', exact: true }).filter({ has: page.getByTestId('desk-titlebar') });

async function opensTheCalendar(page: Page): Promise<void> {
  await page.getByTestId('desk-start').click();
  await page.getByTestId('desk-menu-all-apps').click();
  await page.getByTestId('desk-launcher').locator('[data-testid="launcher-app"][data-app-id="net.avarok.calendar"]').click({ timeout: 60_000 });
  await expect(calendar(page)).toBeVisible();
}

async function opensTheDesktop(page: Page, username: string): Promise<void> {
  expect(await navigateToOffice(page, username, OFFICE), `${username} should reach "${OFFICE}"`).toBe(true);
  await page.getByTestId('node-tab-add').click();
  await expect(page.getByTestId('desktop')).toBeVisible({ timeout: 30_000 });
}

adminMemberTest('two people with one app open see each other in its title bar until one closes it', async ({ admin, member }) => {
  adminMemberTest.setTimeout(420_000);
  expect(await createOffice(admin.page, admin.username, OFFICE), `the admin should create "${OFFICE}"`).toBe(true);
  await opensTheDesktop(admin.page, admin.username);
  await opensTheCalendar(admin.page);
  await opensTheDesktop(member.page, member.username);
  await opensTheCalendar(member.page);

  const theirs = (page: Page): Locator => calendar(page).getByTestId('desk-people');
  await expect(theirs(admin.page)).toHaveAccessibleName(/^1 person in this window: /, { timeout: SEEN_MS });
  await expect(theirs(member.page)).toHaveAccessibleName(/^1 person in this window: /, { timeout: SEEN_MS });

  await theirs(admin.page).click();
  const list: Locator = calendar(admin.page).getByTestId('desk-people-list');
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(list.getByRole('listitem').nth(1)).toContainText(member.username);
  await admin.page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);

  // Seen just above, so this is somebody leaving and not a list that never came.
  await calendar(member.page).locator('.desk-ctl[data-kind="close"]').click();
  await expect(theirs(admin.page)).toHaveCount(0, { timeout: SEEN_MS });
  await expect(calendar(admin.page)).toBeVisible();
});

import { expect, type Locator, type Page } from '@playwright/test';
import { pressAccountMenuItem } from './account-menu.js';

/**
 * Reaching a section of the Settings page.
 *
 * Settings is a page (/settings/<section>), not a pop-up: a list of sections
 * beside the open one. There is no dialog, no tab and nothing to close; leaving
 * is navigating somewhere else (`leaveSettings` goes back to where you were). Below 768px the list and the section take
 * turns, so on a phone the row for another section is only on screen after the
 * section's own "Settings" way back has been pressed.
 *
 * The ids are the app's (src/lib/settings/sections.ts). What used to be the
 * pop-up's tabs: General is `profile`, Connect is in `privacy`, Theme is
 * `appearance`, Notify is `notifications`, Perms is the lower half of `profile`.
 */
export type SettingsSectionId =
  | 'profile' | 'appearance' | 'notifications' | 'privacy' | 'vpn' | 'security' | 'advanced'
  | 'general' | 'members' | 'apps' | 'billing';

/** The workspace's own sections, each with the row of the workspace menu that leads to it. */
export type WorkspaceSectionId = 'general' | 'members' | 'billing';

const WORKSPACE_MENU_ROW: Record<WorkspaceSectionId, string> = {
  general: 'open-workspace-settings',
  members: 'open-members-and-roles',
  billing: 'open-billing-settings',
};

const SECTION_MS: number = 15_000;

/** The open section's pane; it carries the id of the section it shows. */
export function settingsSection(page: Page, section: SettingsSectionId): Locator {
  return page.locator(`[data-testid="settings-section"][data-section="${section}"]`);
}

/** A section's row in the list. A link, so its `href` is the section's address. */
export function settingsNavRow(page: Page, section: SettingsSectionId): Locator {
  return page.getByTestId(`settings-nav-${section}`);
}

/**
 * From anywhere on the Settings page, show `section`.
 *
 * The pane is waited on by its `data-section`, not by the row having been
 * clicked: the workspace's sections load when opened, and the row is marked
 * before the pane has drawn.
 */
export async function showSettingsSection(page: Page, section: SettingsSectionId): Promise<Locator> {
  const pane: Locator = settingsSection(page, section);
  await expect(page.getByTestId('settings-page')).toBeVisible({ timeout: SECTION_MS });
  if (await pane.isVisible()) return pane;

  const row: Locator = settingsNavRow(page, section);
  // A phone showing some other section: the list is one press back.
  if (!(await row.isVisible())) {
    await page.getByTestId('settings-back').click();
  }
  await expect(row, `Settings has no "${section}" row for this account`).toBeVisible({ timeout: SECTION_MS });
  await row.click();
  await expect(pane).toBeVisible({ timeout: SECTION_MS });
  return pane;
}

/** Where the account menu's Settings row leads (TopBar.tsx `requestSettings('profile')`). */
const MENU_LANDS_ON: SettingsSectionId = 'profile';

/**
 * Open Settings from the account menu, at `section`. Resolves to the section's pane.
 *
 * The row navigates to Profile, so that is waited for first. Pressed while Settings already shows
 * `section`, the old pane is still on screen for a moment: taken for the answer, it was replaced
 * by Profile under the click (apps-compute-pool's second visit to Apps, "element was detached").
 */
export async function openSettings(page: Page, section: SettingsSectionId): Promise<Locator> {
  await pressAccountMenuItem(page, 'account-menu-settings');
  await expect(settingsSection(page, MENU_LANDS_ON)).toBeVisible({ timeout: SECTION_MS });
  return showSettingsSection(page, section);
}

/**
 * Open one of the workspace's sections from the workspace menu, as an
 * administrator reaches it. The menu is a Radix dropdown and closes under a
 * re-render like the account menu does, so opening it is retried until the row
 * is there.
 */
export async function openWorkspaceSection(page: Page, section: WorkspaceSectionId): Promise<Locator> {
  const row: Locator = page.getByTestId(WORKSPACE_MENU_ROW[section]);
  await expect(async () => {
    if (!(await row.isVisible())) await page.getByTestId('workspace-switcher').click({ force: true });
    await expect(row).toBeVisible({ timeout: 3_000 });
  }, `the workspace menu never offered "${WORKSPACE_MENU_ROW[section]}"`).toPass({ timeout: 60_000 });
  await expect(row).toBeInViewport({ timeout: 10_000 });
  await row.click();
  const pane: Locator = settingsSection(page, section);
  await expect(pane).toBeVisible({ timeout: SECTION_MS });
  return pane;
}

const onSettings = (page: Page): boolean => new URL(page.url()).pathname.startsWith('/settings');

/**
 * Leave Settings for wherever the person was before they opened it.
 *
 * The pop-up closed in place; a page is left by navigating. Back is the
 * equivalent: every section visited is a history entry, so it is pressed until
 * the address is no longer a Settings one. That returns to the same chat, space
 * or folder, with its query intact, which a click on Home would not. Only for a
 * Settings that was opened from inside the app (the helpers above): a Settings
 * address loaded directly has nothing behind it.
 */
export async function leaveSettings(page: Page): Promise<void> {
  // Six sections of one's own and four of the workspace's: more steps than a spec visits.
  for (let step: number = 0; step < 12 && onSettings(page); step += 1) {
    const before: string = page.url();
    await page.evaluate((): void => window.history.back());
    await expect.poll((): string => page.url(), { timeout: SECTION_MS, message: 'Back did not leave the Settings section' }).not.toBe(before);
  }
  expect(onSettings(page), `still on ${page.url()} after going back`).toBe(false);
  await expect(page.getByTestId('settings-page')).toBeHidden({ timeout: SECTION_MS });
}

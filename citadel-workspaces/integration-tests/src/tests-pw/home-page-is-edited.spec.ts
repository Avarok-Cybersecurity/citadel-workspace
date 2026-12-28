/**
 * The workspace home has a page of its own: an admin edits it, a member sees it without a reload,
 * and a reload reads it back from the server.
 *
 * The specs share one backend, so it ends by saving the page empty, which is the home as it was.
 */
import { expect, type Page } from '@playwright/test';
import { adminMemberTest } from '../fixtures/multi-user.fixture.js';

const editButton = (page: Page) => page.getByTestId('office-edit-content').first();
const rendered = (page: Page) => page.locator('div.prose').first();

async function goHome(page: Page): Promise<void> {
  await page.getByTestId('sidebar-home').click();
  await expect(editButton(page)).toBeVisible({ timeout: 60_000 });
}

/** Aria-disabled reads as disabled, so this waits for the server's answers, not only for the button. */
async function saveHome(page: Page, content: (existing: string) => string): Promise<void> {
  await expect(editButton(page)).toBeEnabled({ timeout: 60_000 });
  await editButton(page).click();
  const text = page.getByPlaceholder(/Write this page here/i).first();
  await expect(text).toBeVisible({ timeout: 30_000 });
  await text.fill(content(await text.inputValue()));
  await page.getByTestId('office-save-content').click();
  await expect(editButton(page)).toBeVisible({ timeout: 60_000 });
}

adminMemberTest('the home page is edited, reaches a member, and is read back', async ({ admin, member }) => {
  adminMemberTest.setTimeout(300_000);
  const marker = `Home edited at ${Date.now()}`;
  await goHome(admin.page);
  await goHome(member.page);
  await expect(editButton(member.page)).toBeDisabled({ timeout: 60_000 });

  await saveHome(admin.page, (existing) => `${existing}\n\n## ${marker}`);
  try {
    await expect(rendered(admin.page)).toContainText(marker, { timeout: 60_000 });
    await expect(rendered(member.page), 'the member never received the home page').toContainText(marker, { timeout: 60_000 });
    await member.page.reload();
    await goHome(member.page);
    await expect(rendered(member.page), 'the home page was not read back').toContainText(marker, { timeout: 60_000 });
  } finally {
    await saveHome(admin.page, () => '');
  }
  await expect(rendered(admin.page)).not.toContainText(marker, { timeout: 60_000 });
});

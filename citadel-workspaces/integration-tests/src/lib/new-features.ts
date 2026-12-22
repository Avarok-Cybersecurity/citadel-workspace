import type { Page } from 'playwright';

/**
 * The "What's new" slideshow opens once per account, over the workspace, soon after the account
 * first reaches it, and stays until the person closes it. These tests are about something else
 * (the slideshow's own checks are scripts/lib/polish-harness/checks-new-features.mjs), so the person's answer
 * is given for them: Skip, whenever the slideshow is in the way of a test's next action. Skip turns
 * nothing on; it only records that the account has been shown it.
 */
export async function skipNewFeaturesWhenShown(page: Page): Promise<void> {
  await page.addLocatorHandler(page.getByTestId('new-features-modal'), async (modal): Promise<void> => {
    await modal.getByTestId('slideshow-skip').click({ timeout: 10_000 });
  });
}

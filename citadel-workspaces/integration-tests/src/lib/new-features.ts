import type { Locator, Page } from 'playwright';

/** How long Skip may take to answer while the slideshow is on screen. */
const SKIP_WITHIN_MS: number = 10_000;

/**
 * Presses Skip on the slideshow in `modal`. A slideshow that leaves on its own while the press is
 * under way (the test reloaded the page: it is claimed when drawn, so it does not come back) has
 * been answered; one still on screen after a failed press is a failure.
 */
export async function skipSlideshow(modal: Locator): Promise<void> {
  try {
    await modal.getByTestId('slideshow-skip').click({ timeout: SKIP_WITHIN_MS });
  } catch (error: unknown) {
    if (await modal.isVisible()) throw error;
  }
}

/**
 * The "What's new" slideshow opens once per account on each browser (its record is kept in that
 * browser), over the workspace, soon after the account first reaches it, and stays until the
 * person closes it. These tests are about something else (the slideshow's own checks are
 * scripts/lib/polish-harness/checks-new-features.mjs), so the person's answer is given for them:
 * Skip, whenever the slideshow is in the way of a test's next action. Skip turns nothing on; it
 * only records that the account has been shown it. Install it on every page that reaches a
 * workspace, not only the one that registered: a second browser of the account is shown it too.
 */
export async function skipNewFeaturesWhenShown(page: Page): Promise<void> {
  await page.addLocatorHandler(page.getByTestId('new-features-modal'), skipSlideshow);
}

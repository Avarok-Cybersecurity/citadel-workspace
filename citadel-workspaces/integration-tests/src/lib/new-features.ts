import type { Locator, Page } from 'playwright';
import { hierarchyTree, selectRoot } from './focused-tree.js';

/** How long Skip may take to answer while the slideshow is on screen. */
const SKIP_WITHIN_MS: number = 10_000;
/** How often a wait looks again for what it waits for, and for the slideshow. */
const LOOK_EVERY_MS: number = 250;

/**
 * Presses Skip on the slideshow in `modal`. A slideshow that leaves on its own while the press is
 * under way (the test reloaded the page: the workspace server recorded it as shown when it said to
 * show it, so it does not come back) has been answered, and so has one whose page closed (the test
 * finished while the handler ran; asking the closed page threw after the test had passed, failing
 * test:member-mgmt on 0222f9beb); one still on screen after a failed press is a failure.
 */
export async function skipSlideshow(modal: Locator): Promise<void> {
  try {
    await modal.getByTestId('slideshow-skip').click({ timeout: SKIP_WITHIN_MS });
  } catch (error: unknown) {
    if (modal.page().isClosed()) return;
    if (await modal.isVisible()) throw error;
  }
}

/**
 * Waits up to `withinMs` for `target` to be visible, answering the slideshow by Skip whenever it is
 * up. While it is open the rest of the page is aria-hidden, so a role query such as the hierarchy
 * tree matches nothing, and the locator handler below runs only before an action, never for a
 * check: a test that asked "is the tree drawn?" under the slideshow was told no, skipped selecting
 * the workspace's root, and added its space inside whatever was selected (merge-queue run
 * 51283949099, an office at depth 2).
 */
export async function visibleAnsweringNewFeatures(page: Page, target: Locator, withinMs: number): Promise<boolean> {
  const modal: Locator = page.getByTestId('new-features-modal');
  const deadline: number = Date.now() + withinMs;
  while (Date.now() < deadline) {
    if (await modal.isVisible()) await skipSlideshow(modal);
    else if (await target.isVisible()) return true;
    await new Promise<void>((resolve) => setTimeout(resolve, LOOK_EVERY_MS));
  }
  return false;
}

/**
 * The "What's new" slideshow opens once per account, decided by the workspace server
 * (kernel/new_features.rs): over the workspace, soon after a freshly registered account first
 * reaches it, in whichever window asks first, and it stays until the person closes it. Every later
 * sign-in, reload, window or browser of that account is told no. These tests are about something
 * else (the slideshow's own checks are scripts/lib/polish-harness/checks-new-features.mjs), so the
 * person's answer is given for them: Skip, whenever the slideshow is in the way of a test's next
 * action. Skip turns nothing on. Install it on every page that reaches a workspace, not only the
 * one that registered: which window of the account is shown it is whichever asked first.
 */
export async function skipNewFeaturesWhenShown(page: Page): Promise<void> {
  await page.addLocatorHandler(page.getByTestId('new-features-modal'), skipSlideshow);
}

/**
 * Makes the header's "+" add at the workspace's top level: it adds inside the selected node, so the
 * workspace's root is selected when the tree is drawn; an empty workspace has no tree, and its own
 * add-root-node-button always adds at the top. Waits up to `withinMs` for one of the two with the
 * slideshow answered, since under it the tree is aria-hidden and reads as not drawn. False when
 * neither appears or the root cannot be selected.
 */
export async function readyToAddAtTopLevel(page: Page, withinMs: number): Promise<boolean> {
  const tree: Locator = hierarchyTree(page);
  const drawnOrEmpty: Locator = tree.or(page.getByTestId('add-root-node-button')).first();
  if (!(await visibleAnsweringNewFeatures(page, drawnOrEmpty, withinMs))) return false;
  return !(await tree.isVisible()) || (await selectRoot(page)) !== null;
}

import type { Browser, BrowserContext, BrowserContextOptions } from 'playwright';

/**
 * Presses Skip on the "What's new" slideshow the moment it mounts, in the page it runs in.
 *
 * Installed as an init script, so it runs in every page and frame of the context, before any of the
 * app's own scripts, including pages opened later. The slideshow opens once per account (the
 * workspace server decides, kernel/new_features.rs), soon after a new account first reaches the
 * workspace, in whichever window asks first. While it is open the rest of the page is aria-hidden,
 * so a spec that checks anything under it is told the page is empty, and a spec that sweeps dialogs
 * presses its buttons. Answering it here, as a person would with Skip, takes it out of every spec
 * at once; the four per-spec answers this replaces are listed in issue #553.
 *
 * Self-contained: Playwright sends its source text to the page, so it may use nothing from this
 * module. A slideshow already closing (`data-state="closed"`) is left alone.
 */
export function answerNewFeaturesOnMount(): void {
  const answer = (): void => {
    const modal: Element | null = document.querySelector('[data-testid="new-features-modal"]');
    if (modal === null || modal.getAttribute('data-state') === 'closed') return;
    const skip: HTMLElement | null = modal.querySelector('[data-testid="slideshow-skip"]');
    if (skip !== null) skip.click();
  };
  new MutationObserver(answer).observe(document, { childList: true, subtree: false });
}

/** Answers the slideshow in every page of `context`, present and future. */
export async function answerNewFeaturesIn(context: BrowserContext): Promise<void> {
  await context.addInitScript(answerNewFeaturesOnMount);
}

/**
 * A browser context for an integration spec: the slideshow is answered in all of its pages. Every
 * spec opens its contexts here; scripts/check-test-contexts-answer-new-features.mjs refuses any
 * other `newContext`; @playwright/test's own `context` is answered by fixtures/answered-test.ts.
 */
export async function openContext(browser: Browser, options?: BrowserContextOptions): Promise<BrowserContext> {
  const context: BrowserContext = await browser.newContext(options);
  await answerNewFeaturesIn(context);
  return context;
}

/** A context in which the slideshow is left for the spec to answer: only the slideshow's own spec. */
export async function openContextShowingNewFeatures(browser: Browser, options?: BrowserContextOptions): Promise<BrowserContext> {
  return browser.newContext(options);
}

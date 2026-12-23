/**
 * The skip handler gives up on a slideshow only when it has gone. In run 51229872307 a test
 * reloaded the page while Skip was being pressed; the slideshow, shown once per account, never came
 * back, and the press waited out its timeout and failed the test.
 *
 * Fake modal: Playwright's Locator cannot exist under vitest, and what is under test is only
 * whether a failed press is rethrown. The fake scripts the press and what is on screen after it.
 */
import { describe, expect, it } from 'vitest';
import type { Locator, Page } from 'playwright';
import { skipSlideshow, visibleAnsweringNewFeatures } from '../new-features.js';

// `pageClosed` defaults to false: every case but one is about a page that stays open.
function modal(press: () => Promise<void>, stillShown: boolean, pageClosed: boolean = false): Locator {
  // A closed page answers every question by throwing, as Playwright's does.
  const closed = (): never => { throw new Error('locator.isVisible: Target page, context or browser has been closed'); };
  const skip = { click: press } as unknown as Locator;
  return {
    getByTestId: (): Locator => skip,
    isVisible: async (): Promise<boolean> => (pageClosed ? closed() : stillShown),
    page: (): Page => ({ isClosed: (): boolean => pageClosed }) as unknown as Page,
  } as unknown as Locator;
}

const fails = (): Promise<void> => Promise.reject(new Error('locator.click: Timeout 10000ms exceeded'));

describe('skipSlideshow', () => {
  it('presses Skip', async () => {
    let pressed: boolean = false;
    await skipSlideshow(modal(async () => { pressed = true; }, false));
    expect(pressed).toBe(true);
  });

  it('is done when the slideshow left on its own while Skip was pressed', async () => {
    await expect(skipSlideshow(modal(fails, false))).resolves.toBeUndefined();
  });

  it('is done when the page closed while Skip was pressed', async () => {
    await expect(skipSlideshow(modal(fails, false, true))).resolves.toBeUndefined();
  });

  it('fails when Skip could not be pressed and the slideshow is still there', async () => {
    await expect(skipSlideshow(modal(fails, true))).rejects.toThrow('Timeout 10000ms');
  });
});

/** A page whose slideshow is up until Skip is pressed, and whose `target` shows only once it is gone. */
function pageWithSlideshow(up: boolean): { page: Page; target: Locator; skips: () => number } {
  let shown: boolean = up;
  let skips: number = 0;
  const skip = { click: async (): Promise<void> => { skips += 1; shown = false; } } as unknown as Locator;
  const modal = { getByTestId: (): Locator => skip, isVisible: async (): Promise<boolean> => shown } as unknown as Locator;
  // Aria-hidden under the slideshow: the target reads as not drawn while it is up.
  const target = { isVisible: async (): Promise<boolean> => !shown } as unknown as Locator;
  return { page: { getByTestId: (): Locator => modal } as unknown as Page, target, skips: (): number => skips };
}

describe('visibleAnsweringNewFeatures', () => {
  it('answers the slideshow, then finds what it hid', async () => {
    const { page, target, skips } = pageWithSlideshow(true);
    await expect(visibleAnsweringNewFeatures(page, target, 2_000)).resolves.toBe(true);
    expect(skips()).toBe(1);
  });

  it('finds the target at once when no slideshow is up', async () => {
    const { page, target, skips } = pageWithSlideshow(false);
    await expect(visibleAnsweringNewFeatures(page, target, 2_000)).resolves.toBe(true);
    expect(skips()).toBe(0);
  });

  it('says no when the target never appears', async () => {
    const { page } = pageWithSlideshow(false);
    const never = { isVisible: async (): Promise<boolean> => false } as unknown as Locator;
    await expect(visibleAnsweringNewFeatures(page, never, 600)).resolves.toBe(false);
  });
});

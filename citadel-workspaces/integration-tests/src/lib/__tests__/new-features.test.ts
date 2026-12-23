/**
 * The skip handler gives up on a slideshow only when it has gone. In run 51229872307 a test
 * reloaded the page while Skip was being pressed; the slideshow, claimed when drawn, never came
 * back, and the press waited out its timeout and failed the test.
 *
 * Fake modal: Playwright's Locator cannot exist under vitest, and what is under test is only
 * whether a failed press is rethrown. The fake scripts the press and what is on screen after it.
 */
import { describe, expect, it } from 'vitest';
import type { Locator } from 'playwright';
import { skipSlideshow } from '../new-features.js';

function modal(press: () => Promise<void>, stillShown: boolean): Locator {
  const skip = { click: press } as unknown as Locator;
  return { getByTestId: (): Locator => skip, isVisible: async (): Promise<boolean> => stillShown } as unknown as Locator;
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

  it('fails when Skip could not be pressed and the slideshow is still there', async () => {
    await expect(skipSlideshow(modal(fails, true))).rejects.toThrow('Timeout 10000ms');
  });
});

import { strict as assert } from 'node:assert';

/**
 * The toast a wake notice's expired link shows, in a real engine at desktop and phone widths: it
 * says the notification expired, stays until closed (it has a close button), and fits the screen.
 */
async function anExpiredNotificationSaysSoAndFits({ page, url, viewport }) {
  await page.goto(url('wake-link-expired-toast'));
  const toast = page.locator('[data-sonner-toast]');
  await toast.waitFor({ state: 'visible' });
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {}))));
  assert.equal(await toast.locator('[data-title]').textContent(), 'This notification has expired');
  assert.equal(await toast.locator('[data-close-button]').count(), 1, 'the toast has no close button');
  const box = await toast.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= viewport.width + 0.5, `the toast ${JSON.stringify(box)} leaves the ${viewport.width}px page`);
  assert.ok(box.y >= 0 && box.y + box.height <= viewport.height + 0.5, `the toast ${JSON.stringify(box)} leaves the ${viewport.height}px-high page`);
  for (const part of ['[data-title]', '[data-description]']) {
    const spill = await toast.locator(part).evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(spill <= 0, `${part} overflows its box by ${spill}px`);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `the page scrolls sideways by ${overflow}px`);
}

export const WAKE_LINK_CHECKS = { anExpiredNotificationSaysSoAndFits };

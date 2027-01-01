/** Finding and doing things on the notepad harness's desktop, as a person does them. */
export const KEY = (name) => `[data-key="file:${name}"]`;
export const icon = (page, name) => page.locator(`[data-testid="desk-icon"]${KEY(name)}`);
export const card = (page, name) => page.locator(`[data-testid="desk-card"]${KEY(name)}`);
export const field = (within) => within.getByTestId('app-text-field');
export const saved = (page, name) => page.evaluate((n) => window.__desk.text(n), name);
export const box = (at) => at.evaluate((el) => { const b = el.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
export const near = (a, b, by = 1.5) => Math.abs(a - b) <= by;
export const overlap = (a, b) => a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;

/** Waits for `read` to give what `is` accepts, and answers the last thing it gave either way. */
export async function until(read, is, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const now = await read();
    if (is(now) || Date.now() > end) return now;
    await new Promise((done) => { setTimeout(done, 50); });
  }
}
/** Nothing on the desktop is moving any more. A notice's line counts down its six seconds and moves nothing else. */
export const still = (page) => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || a.animationName === 'desk-drain' || a.effect?.getComputedTiming().iterations === Infinity));

/** The menu of a thing on the desktop: the right button, or a finger held on it. */
export async function menuOf(page, at, phone) {
  await still(page);
  if (phone) {
    const b = await box(at);
    // This finger is the page's own event, which no browser lets anything capture.
    await page.evaluate(() => { const take = Element.prototype.setPointerCapture; Element.prototype.setPointerCapture = function capture(id) { if (id !== 5) take.call(this, id); }; });
    const finger = { pointerType: 'touch', pointerId: 5, isPrimary: true, button: 0, buttons: 1, bubbles: true, cancelable: true, clientX: b.x + 30, clientY: b.y + 20 };
    await at.dispatchEvent('pointerdown', finger);
    await page.getByRole('menu').first().waitFor();
    await at.dispatchEvent('pointerup', { ...finger, buttons: 0 });
  } else await at.click({ button: 'right', position: { x: 40, y: 20 } });
  await page.getByRole('menu').first().waitFor();
}
export async function choose(page, row) {
  await page.getByRole('menuitem', { name: row }).first().click();
}
/** Opens the desktop with nothing over its ground. */
export async function desktop(page, origin, query) {
  await page.goto(`${origin}/?${query}`);
  // A space seen for the first time opens on the launcher; on a phone that covers the ground.
  const close = page.getByRole('button', { name: /^Close/ });
  await close.or(icon(page, 'Standup.txt')).or(card(page, 'Standup.txt')).first().waitFor({ timeout: 30_000 });
  await until(() => close.count(), (n) => n > 0, 1000);
  while (await close.count() > 0) { await close.first().click(); await still(page); }
  await icon(page, 'Standup.txt').or(card(page, 'Standup.txt')).first().waitFor({ timeout: 30_000 });
}

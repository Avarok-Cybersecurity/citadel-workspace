import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

/**
 * Full screen for a pane (shared/FullscreenPane.tsx), in a real browser, on the desktop's tab and
 * an app's: the page is what the browser is given, the pane fills it, and everything the app
 * draws beside a pane (a menu, a toast, a question, a ringing call) is still in sight and in
 * reach. The desktop's way in and out stands in its own notch (on a phone the way in is the tab
 * row's), and Escape goes one step at a time there. Once with the browser's Fullscreen API and once with it taken away, as on an iPhone.
 */
const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; };
const boxSrc = `const box = ${box.toString()};`;
const phoneOf = (viewport) => viewport.width < 768;

/** Waits until the page holds the screen, or no longer does; says when if it never happens. */
async function holdsScreen(page, held, when) {
  await page.waitForFunction((want) => ((document.fullscreenElement ?? document.webkitFullscreenElement ?? null) !== null) === want, held, { timeout: 10_000 })
    .catch(() => { throw new Error(`the page ${held ? 'was not given' : 'still holds'} the screen ${when}`); });
}

/** Presses the desktop's own way in: in the notch, which grows under the pointer; on a phone in the tab row. */
async function pressIn(page, phone) {
  if (phone) { await page.getByTestId('pane-fullscreen').click(); return; }
  await page.getByTestId('desk-notch-place').hover();
  await page.getByTestId('desk-notch-screen').click();
}
/** Waits until the desktop's pane fills the page, or stands in its place again. */
const filledIs = (page, want) => page.waitForFunction((on) => (getComputedStyle(document.querySelector('[data-testid="desk"], [data-testid="desk-phone"]').closest('[role="tabpanel"]')).position === 'fixed') === on, want);

/** The page and what full screen needs from it: both engines implement the Fullscreen API on a desktop; a phone-sized WebKit window still does here, so the page-filling path is checked with the API taken away. */
async function aPaneFillsTheScreen({ page, url, viewport }, withoutApi = false) {
  if (withoutApi) await page.addInitScript(() => { Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => false }); Element.prototype.requestFullscreen = undefined; Element.prototype.webkitRequestFullscreen = undefined; });
  await page.goto(url('desk-tab'));
  // A browser gives the screen only to the window in front.
  await page.bringToFront();
  await page.getByRole('button', { name: 'Open apps' }).click();
  await page.locator('[data-testid="desk"], [data-testid="desk-phone"]').waitFor();
  await settled(page);
  const phone = phoneOf(viewport);
  // Safari keeps Escape for itself while it holds the screen: one press leaves, whatever is open. Chromium hands it to the page.
  const keepsEscape = !withoutApi && page.context().browser().browserType().name() === 'webkit';
  // Neither row of the page's own is over the desktop: no button of the pane's beside the tabs, where the desktop has one.
  assert.equal(await page.getByTestId('pane-fullscreen').count(), phone ? 1 : 0);
  if (phone) { const size = await page.getByTestId('pane-fullscreen').boundingBox(); assert.ok(size.width >= 44 && size.height >= 44, `the full-screen button is ${size.width}x${size.height}`); }
  else assert.deepEqual([await page.getByTestId('desk-notch-screen').getAttribute('aria-label'), await page.getByTestId('desk-notch-screen').getAttribute('aria-pressed')], ['Full screen', 'false']);
  // Nothing but the person's press starts it: the page has not asked on its own.
  assert.equal(await page.evaluate(() => document.fullscreenElement ?? document.webkitFullscreenElement ?? null), null, 'the page is full screen before anyone asked');
  await page.evaluate(() => { window.deskEl = document.querySelector('[data-testid="desk"], [data-testid="desk-phone"]'); });
  await pressIn(page, phone);
  await filledIs(page, true);
  if (!withoutApi) await holdsScreen(page, true, 'after the button was pressed');
  await settled(page);
  const filled = await page.evaluate(`(() => { ${boxSrc}
    const pane = window.deskEl.closest('[role="tabpanel"]');
    const full = document.fullscreenElement ?? document.webkitFullscreenElement ?? null;
    const chrome = document.querySelector('[data-testid="harness-chrome"]');
    const at = document.elementFromPoint(20, 20);
    return { pane: box(pane), view: { w: innerWidth, h: innerHeight }, full: full === null ? null : full === document.documentElement ? 'page' : 'other', chromeCovered: !chrome.contains(at) && pane.contains(at),
      same: window.deskEl === document.querySelector('[data-testid="desk"], [data-testid="desk-phone"]'), deskTop: window.deskEl.getBoundingClientRect().y, rows: document.querySelectorAll('[data-testid="pane-fullscreen-bar"]').length };
  })()`);
  assert.deepEqual({ x: filled.pane.x, y: filled.pane.y, w: filled.pane.w, h: filled.pane.h }, { x: 0, y: 0, w: filled.view.w, h: filled.view.h }, 'the pane does not fill the page');
  assert.ok(filled.chromeCovered, 'the app\'s own bar shows through the full-screen pane');
  assert.equal(filled.full, withoutApi ? null : 'page', withoutApi ? 'full screen was asked of a browser that has none' : 'the browser was not given the page to fill the screen with');
  assert.ok(filled.same, 'going full screen drew the pane\'s contents again from nothing');
  assert.deepEqual([filled.deskTop, filled.rows], [0, 0], 'something stands over the desktop in full screen');
  if (!phone) assert.deepEqual([await page.getByTestId('desk-notch-screen').getAttribute('aria-label'), await page.getByTestId('desk-notch-screen').getAttribute('aria-pressed')], ['Leave full screen', 'true']);

  // Once its first moment is over the notch is at rest, and the way out still stands in it.
  if (!phone) {
    await page.mouse.move(600, 500);
    await page.locator('[data-testid="desk-notch"][data-view="rest"]').waitFor({ timeout: 8000 });
    await settled(page);
    const out = await page.getByTestId('desk-notch-screen').evaluate((el) => { const r = el.getBoundingClientRect(); const n = el.closest('.desk-notch').getBoundingClientRect(); const svg = el.querySelector('svg').getBoundingClientRect(); return { seen: el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)), within: r.right <= n.right && r.bottom <= n.bottom + 0.5, glyph: svg.width }; });
    assert.deepEqual(out, { seen: true, within: true, glyph: 16 }, 'the way out of full screen is not in sight at rest');
  }

  // What the app draws beside a pane is in sight and in reach: a menu, a toast, a question, a ringing call.
  const reachable = (locator) => locator.evaluate((el) => { const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return r.width > 0 && r.height > 0 && r.x >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5 && top !== null && el.contains(top); });
  if (!phone) {
    await page.getByTestId('desk-start').click();
    const menu = page.getByTestId('desk-menu');
    await menu.waitFor();
    await settled(page);
    assert.ok(await reachable(page.getByRole('menuitem', { name: /App Store/ })), 'the Start menu is not in reach in full screen');
    if (keepsEscape) await page.getByRole('menuitem', { name: /All apps/ }).click(); else await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    await filledIs(page, true);
    assert.equal(await page.getByTestId('desk-notch-hint').count(), 0, 'Escape on an open menu also counted towards leaving');
  }
  await page.getByTestId('launcher-store').click();
  const toast = page.getByText('The App Store is open');
  await toast.waitFor();
  await settled(page);
  assert.ok(await reachable(toast), 'a toast is not in sight in full screen');
  await page.evaluate(() => window.harnessAsk());
  const allow = page.getByRole('button', { name: 'Allow' });
  await allow.waitFor();
  await settled(page);
  assert.ok(await reachable(allow), 'a question is not in reach in full screen');
  await allow.click();
  await page.evaluate(() => window.harnessRing());
  const decline = page.getByRole('button', { name: /Decline/ });
  await decline.waitFor();
  await settled(page);
  assert.ok(await reachable(decline), 'an incoming call is not in reach in full screen');
  await decline.click();
  assert.equal(await page.getByTestId('harness-answers').textContent(), 'allowed,declined');

  // Escape: first what it says it will do, then it does it. Any other key takes the first press back.
  if (keepsEscape) {
    await page.evaluate(() => { window.hinted = false; new MutationObserver(() => { window.hinted ||= document.querySelector('[data-testid="desk-notch-hint"]') !== null; }).observe(document.body, { childList: true, subtree: true }); });
    await page.keyboard.press('Escape');
    await filledIs(page, false);
    assert.equal(await page.evaluate(() => window.hinted), false, 'a second press was promised where the first leaves');
    await pressIn(page, phone);
    await holdsScreen(page, true, 'after Escape and the button again');
    await page.evaluate(() => (document.exitFullscreen ?? document.webkitExitFullscreen).call(document));
  } else {
    await page.keyboard.press('Escape');
    await page.getByTestId('desk-notch-hint').waitFor();
    assert.match(await page.getByTestId('desk-notch-hint').innerText(), /once more leaves full screen/);
    await page.keyboard.press('ArrowRight');
    await page.getByTestId('desk-notch-hint').waitFor({ state: 'detached' });
    await filledIs(page, true);
    await page.keyboard.press('Escape');
    await page.getByTestId('desk-notch-hint').waitFor();
    await page.keyboard.press('Escape');
  }
  await filledIs(page, false);
  await holdsScreen(page, false, 'after the second Escape');
  const back = await page.evaluate(() => ({ same: window.deskEl === document.querySelector('[data-testid="desk"], [data-testid="desk-phone"]'), chrome: document.querySelector('[data-testid="harness-chrome"]').contains(document.elementFromPoint(20, 20)) }));
  assert.deepEqual(back, { same: true, chrome: true });

  // The browser takes the screen back by itself (its own key, another window): the desktop goes back with it.
  if (!withoutApi) {
    await pressIn(page, phone);
    await holdsScreen(page, true, 'after the button was pressed again');
    await page.evaluate(() => (document.exitFullscreen ?? document.webkitExitFullscreen).call(document));
    await filledIs(page, false);
  }
  // The same button leaves; and a pane that goes away while full screen (another tab is asked for from outside it) gives the screen back.
  if (!phone) {
    await pressIn(page, phone);
    await filledIs(page, true);
    await pressIn(page, phone);
    await filledIs(page, false);
  }
  await pressIn(page, phone);
  await filledIs(page, true);
  if (!withoutApi) await holdsScreen(page, true, 'after the button was pressed a last time');
  await page.evaluate(() => window.harnessAskForPage());
  await page.getByTestId('node-tabs-page').waitFor();
  await holdsScreen(page, false, 'after the pane went away');
  await page.getByRole('tab', { name: 'Desktop' }).click();

  // An app's pane has the same control, and no other tab has one.
  await page.getByRole('tab', { name: 'Kanban' }).click();
  assert.equal(await page.getByTestId('pane-fullscreen').getAttribute('aria-label'), 'Show Kanban full screen');
  await page.getByTestId('pane-fullscreen').click();
  await page.getByTestId('pane-fullscreen-bar').waitFor();
  assert.deepEqual(await page.getByTestId('pane-fullscreen').evaluate((el) => [el.getAttribute('aria-pressed'), el === document.activeElement]), ['true', true]);
  if (withoutApi) await page.keyboard.press('Escape'); else await page.getByTestId('pane-fullscreen').click();
  await page.getByTestId('pane-fullscreen-bar').waitFor({ state: 'detached' });
  await page.getByRole('tab', { name: 'Page' }).click();
  assert.equal(await page.getByTestId('pane-fullscreen').count(), 0, 'the page has a full-screen button');
}
aPaneFillsTheScreen.colourBlind = true;
const aPaneFillsThePageWithoutTheApi = (context) => aPaneFillsTheScreen(context, true);
aPaneFillsThePageWithoutTheApi.colourBlind = true;

export const PANE_FULLSCREEN_CHECKS = { aPaneFillsTheScreen, aPaneFillsThePageWithoutTheApi };

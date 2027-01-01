import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

/**
 * Full screen for a pane (shared/FullscreenPane.tsx), in a real browser, on the desktop's tab and
 * an app's: the page is what the browser is given, the pane fills it, and everything the app
 * draws beside a pane (a menu, a toast, a question, a ringing call) is still in sight and in
 * reach. Once with the browser's Fullscreen API and once with it taken away, as on an iPhone.
 */
const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; };
const boxSrc = `const box = ${box.toString()};`;
const phoneOf = (viewport) => viewport.width < 768;

/** Waits until the page holds the screen, or no longer does; says when if it never happens. */
async function holdsScreen(page, held, when) {
  await page.waitForFunction((want) => ((document.fullscreenElement ?? document.webkitFullscreenElement ?? null) !== null) === want, held, { timeout: 10_000 })
    .catch(() => { throw new Error(`the page ${held ? 'was not given' : 'still holds'} the screen ${when}`); });
}

/** The page and what full screen needs from it: both engines implement the Fullscreen API on a desktop; a phone-sized WebKit window still does here, so the page-filling path is checked with the API taken away. */
async function aPaneFillsTheScreen({ page, url, viewport }, withoutApi = false) {
  if (withoutApi) await page.addInitScript(() => { Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => false }); Element.prototype.requestFullscreen = undefined; Element.prototype.webkitRequestFullscreen = undefined; });
  await page.goto(url('desk-tab'));
  // A browser gives the screen only to the window in front.
  await page.bringToFront();
  await page.getByRole('button', { name: 'Open apps' }).click();
  await page.locator('[data-testid="desk"], [data-testid="desk-phone"]').waitFor();
  await settled(page);
  const button = page.getByTestId('pane-fullscreen');
  assert.equal(await button.getAttribute('aria-label'), 'Show the desktop full screen');
  assert.equal(await button.getAttribute('aria-pressed'), 'false');
  const size = await button.boundingBox();
  assert.ok(size.width >= 44 && size.height >= 44, `the full-screen button is ${size.width}x${size.height}`);
  // Nothing but the person's press starts it: the page has not asked on its own.
  assert.equal(await page.evaluate(() => document.fullscreenElement ?? document.webkitFullscreenElement ?? null), null, 'the page is full screen before anyone asked');
  await page.evaluate(() => { window.deskEl = document.querySelector('[data-testid="desk"], [data-testid="desk-phone"]'); });
  await button.click();
  await page.getByTestId('pane-fullscreen-bar').waitFor();
  if (!withoutApi) await holdsScreen(page, true, 'after the button was pressed');
  await settled(page);
  const filled = await page.evaluate(`(() => { ${boxSrc}
    const pane = document.querySelector('[data-testid="pane-fullscreen-bar"]').parentElement;
    const full = document.fullscreenElement ?? document.webkitFullscreenElement ?? null;
    const chrome = document.querySelector('[data-testid="harness-chrome"]');
    const at = document.elementFromPoint(20, 20);
    return { pane: box(pane), view: { w: innerWidth, h: innerHeight }, full: full === null ? null : full === document.documentElement ? 'page' : 'other', chromeCovered: !chrome.contains(at) && pane.contains(at),
      same: window.deskEl === document.querySelector('[data-testid="desk"], [data-testid="desk-phone"]'), focus: document.activeElement?.getAttribute('data-testid'), pressed: document.querySelector('[data-testid="pane-fullscreen"]').getAttribute('aria-pressed'), name: document.querySelector('[data-testid="pane-fullscreen"]').getAttribute('aria-label') };
  })()`);
  assert.deepEqual({ x: filled.pane.x, y: filled.pane.y, w: filled.pane.w, h: filled.pane.h }, { x: 0, y: 0, w: filled.view.w, h: filled.view.h }, 'the pane does not fill the page');
  assert.ok(filled.chromeCovered, 'the app\'s own bar shows through the full-screen pane');
  assert.equal(filled.full, withoutApi ? null : 'page', withoutApi ? 'full screen was asked of a browser that has none' : 'the browser was not given the page to fill the screen with');
  assert.ok(filled.same, 'going full screen drew the pane\'s contents again from nothing');
  assert.deepEqual([filled.pressed, filled.name, filled.focus], ['true', 'Leave full screen', 'pane-fullscreen']);

  // What the app draws beside a pane is in sight and in reach: a menu, a toast, a question, a ringing call.
  const reachable = (locator) => locator.evaluate((el) => { const r = el.getBoundingClientRect(); const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return r.width > 0 && r.height > 0 && r.x >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5 && top !== null && el.contains(top); });
  if (!phoneOf(viewport)) {
    await page.getByTestId('desk-start').click();
    const menu = page.getByTestId('desk-menu');
    await menu.waitFor();
    await settled(page);
    assert.ok(await reachable(page.getByRole('menuitem', { name: /App Store/ })), 'the Start menu is not in reach in full screen');
    // Where the browser holds the screen its own Escape leaves full screen first, whatever is open; where the page does, Escape closes the menu and the pane stays.
    if (withoutApi) {
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'detached' });
      assert.equal(await page.getByTestId('pane-fullscreen-bar').count(), 1, 'Escape on an open menu left full screen');
    } else {
      await page.getByRole('menuitem', { name: /All apps/ }).click();
      await menu.waitFor({ state: 'detached' });
    }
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

  // Escape leaves (the browser's own where it holds the screen), and the keyboard is back on the button.
  if (withoutApi) await page.keyboard.press('Escape');
  else await page.evaluate(() => (document.exitFullscreen ?? document.webkitExitFullscreen).call(document));
  await page.getByTestId('pane-fullscreen-bar').waitFor({ state: 'detached' });
  const back = await page.evaluate(() => ({ focus: document.activeElement?.getAttribute('data-testid'), pressed: document.querySelector('[data-testid="pane-fullscreen"]').getAttribute('aria-pressed'), same: window.deskEl === document.querySelector('[data-testid="desk"], [data-testid="desk-phone"]'), chrome: document.querySelector('[data-testid="harness-chrome"]').contains(document.elementFromPoint(20, 20)) }));
  assert.deepEqual(back, { focus: 'pane-fullscreen', pressed: 'false', same: true, chrome: true });

  // The same button leaves; and a pane that goes away while full screen (another tab is asked for from outside it) gives the screen back.
  await page.getByTestId('pane-fullscreen').click();
  await page.getByTestId('pane-fullscreen-bar').waitFor();
  await page.getByTestId('pane-fullscreen').click();
  await page.getByTestId('pane-fullscreen-bar').waitFor({ state: 'detached' });
  await page.getByTestId('pane-fullscreen').click();
  await page.getByTestId('pane-fullscreen-bar').waitFor();
  if (!withoutApi) await holdsScreen(page, true, 'after the button was pressed a third time');
  await page.evaluate(() => window.harnessAskForPage());
  await page.getByTestId('node-tabs-page').waitFor();
  await holdsScreen(page, false, 'after the pane went away');
  assert.equal(await page.getByTestId('pane-fullscreen-bar').count(), 0, 'the bar of a pane that went away is still drawn');
  await page.getByRole('tab', { name: 'Desktop' }).click();

  // An app's pane has the same control, and no other tab has one.
  await page.getByRole('tab', { name: 'Kanban' }).click();
  assert.equal(await page.getByTestId('pane-fullscreen').getAttribute('aria-label'), 'Show Kanban full screen');
  await page.getByRole('tab', { name: 'Page' }).click();
  assert.equal(await page.getByTestId('pane-fullscreen').count(), 0, 'the page has a full-screen button');
}
aPaneFillsTheScreen.colourBlind = true;
const aPaneFillsThePageWithoutTheApi = (context) => aPaneFillsTheScreen(context, true);
aPaneFillsThePageWithoutTheApi.colourBlind = true;

export const PANE_FULLSCREEN_CHECKS = { aPaneFillsTheScreen, aPaneFillsThePageWithoutTheApi };

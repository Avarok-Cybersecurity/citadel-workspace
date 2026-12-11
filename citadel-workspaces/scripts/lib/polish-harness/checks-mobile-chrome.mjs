import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

/**
 * The phone's chrome (scenarios-mobile-chrome.jsx), measured in a real engine. Layering is read
 * geometrically: what elementFromPoint finds at the centre of what was opened must belong to it,
 * not to the connection strip, and the two must overlap there, or the reading proves nothing.
 */

/** The topmost element at `testid`'s centre, and whether it belongs to that element. */
const topAtCentre = (page, testid) => page.evaluate((id) => {
  const el = document.querySelector(`[data-testid="${id}"]`);
  if (el === null) return { error: `no ${id}` };
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return { box: r.toJSON(), owns: hit !== null && el.contains(hit), hit: hit === null ? null : (hit.closest('[data-testid]')?.getAttribute('data-testid') ?? hit.tagName) };
}, testid);

/** Whether two boxes share any area. */
const intersect = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** What is on top in the band where `box` crosses the strip: it must be inside `selector`. */
const ownsTheBand = (page, box, banner, selector) => page.evaluate(({ x, y, sel }) => document.elementFromPoint(x, y)?.closest(sel) != null, {
  x: box.x + box.width / 2, y: (Math.max(box.y, banner.y) + Math.min(box.y + box.height, banner.y + banner.height)) / 2, sel: selector,
});

/** The strip's box, at rest. */
const strip = async (page) => {
  await page.getByTestId('retry-status').waitFor({ state: 'visible', timeout: 8000 });
  return page.getByTestId('retry-status').boundingBox();
};

async function overStrip(page, testid, what) {
  await settled(page);
  const banner = await strip(page);
  const top = await topAtCentre(page, testid);
  assert.ok(!top.error, top.error);
  assert.ok(top.owns, `${what}: its centre hits ${top.hit}, not ${what}`);
  return { banner, box: top.box };
}

async function theDrawerAndItsExplanationAreAboveTheStrip({ page, url, viewport }) {
  await page.goto(url('mobile-chrome-shell'));
  if (viewport.width >= 768) {
    // The computer: the chip stays in the top bar, and its explanation opens over the strip.
    await page.getByRole('button', { name: 'Why download the agent' }).click();
    const { banner, box } = await overStrip(page, 'agent-download-chip-why', 'the top bar chip’s explanation');
    assert.ok(intersect(box, banner), `the explanation ${JSON.stringify(box)} does not overlap the strip ${JSON.stringify(banner)}`);
    assert.ok(await ownsTheBand(page, box, banner, '[data-testid="agent-download-chip-why"]'), 'the strip is painted over the explanation where they cross');
    return;
  }
  assert.equal(await page.getByTestId('chip-row').getByTestId('agent-download-chip').count(), 0, 'the phone top bar still carries the chip');
  await page.getByTestId('open-drawer').click();
  const drawer = page.locator('[data-sidebar="sidebar"][data-mobile="true"]');
  await drawer.waitFor({ state: 'visible' });
  await drawer.evaluate((n) => n.setAttribute('data-testid', 'the-drawer'));
  const { banner, box } = await overStrip(page, 'the-drawer', 'the drawer');
  // The strip spans the screen below the header; the drawer's own centre may sit below the strip, so
  // the strip's band inside the drawer is read too: there, the drawer must be on top.
  const band = await page.evaluate(({ y, x }) => document.elementFromPoint(x, y)?.closest('[data-sidebar="sidebar"]') !== null, { y: banner.y + banner.height / 2, x: box.x + box.width / 2 });
  assert.ok(band, 'the strip is painted over the open drawer');
  const row = drawer.getByTestId('agent-download-chip');
  assert.equal(await row.getAttribute('data-audience'), 'a-computer');
  const link = await drawer.getByTestId('agent-download-chip-link').boundingBox();
  assert.ok(link.height >= 44, `the drawer's download row is ${link.height}px tall`);
  const close = await drawer.getByTestId('mobile-drawer-close').boundingBox();
  assert.ok(close.width >= 44 && close.height >= 44, `the drawer's close button is ${close.width}x${close.height}`);
  await drawer.getByRole('button', { name: 'About Citadel for computers' }).click();
  const why = await overStrip(page, 'agent-download-chip-why', 'the download row’s explanation');
  assert.ok(intersect(why.box, banner), `the explanation ${JSON.stringify(why.box)} does not overlap the strip ${JSON.stringify(banner)}`);
  assert.ok(await ownsTheBand(page, why.box, banner, '[data-testid="agent-download-chip-why"]'), 'the strip is painted over the explanation where they cross');
  await page.keyboard.press('Escape');
  await drawer.getByTestId('mobile-drawer-close').click();
  await drawer.waitFor({ state: 'hidden' });
}

async function aNetworkWatchRetryRaisesNoStrip({ page, url }) {
  await page.goto(url('mobile-chrome-watch-retry'));
  await page.getByTestId('watch-retry-ready').waitFor({ state: 'attached', timeout: 8000 });
  await settled(page);
  assert.equal(await page.getByTestId('retry-status').count(), 0, 'a network-watch retry is shown as a strip');
  // CONTROL in the same engine: the session's own link retrying is shown.
  await page.goto(url('mobile-chrome-link-retry'));
  await page.getByTestId('retry-status').waitFor({ state: 'visible', timeout: 8000 });
  assert.equal(await page.getByTestId('retry-status').getAttribute('data-target'), 'ServerLink');
}

async function goingOfflineAndBackIsHeard({ page, url }) {
  await page.goto(url('mobile-chrome-signals'));
  const heard = page.getByTestId('signals-heard');
  await heard.waitFor({ state: 'attached', timeout: 8000 });
  await page.context().setOffline(true);
  await page.waitForFunction(() => document.querySelector('[data-testid="signals-heard"]').textContent.includes('offline'), undefined, { timeout: 5000 });
  await page.context().setOffline(false);
  await page.waitForFunction(() => document.querySelector('[data-testid="signals-heard"]').textContent.includes('online'), undefined, { timeout: 5000 });
  const order = await heard.locator('li').allTextContents();
  assert.deepEqual(order.filter((r) => r === 'offline' || r === 'online'), ['offline', 'online'], `heard ${order.join(', ')}`);
}

async function theAgentPageHasItsOwnWayBack({ page, url }) {
  await page.goto(url('mobile-chrome-agent-page'));
  const back = page.getByTestId('page-back');
  await back.waitFor({ state: 'visible', timeout: 8000 });
  await settled(page);
  const banner = await strip(page);
  const top = await topAtCentre(page, 'page-back');
  assert.ok(top.owns, `the back control's centre hits ${top.hit}: the strip covers it`);
  assert.ok(!intersect(top.box, banner), `the back control ${JSON.stringify(top.box)} lies under the strip ${JSON.stringify(banner)}`);
  assert.ok(top.box.height >= 44, `the back control is ${top.box.height}px tall`);
  // The page's own control, never page.goBack(): an installed app has no Back button to press.
  await back.click();
  await page.getByTestId('back-in-workspace').waitFor({ state: 'visible', timeout: 5000 });
}

/**
 * With the iOS keyboard open (the visual viewport shrunk by 340px and panned 300px down, as #392's
 * check:mobile-fit drives it), the dialog is whole inside what is visible and the strip sits at the
 * visible top, under the header; closed, both are back where they were.
 */
async function theKeyboardHidesNeitherDialogNorStrip({ page, url }) {
  await page.goto(url('mobile-chrome-keyboard'));
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ state: 'visible', timeout: 8000 });
  await settled(page);
  const header = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize) * 3.5);
  const before = { dialog: await dialog.boundingBox(), strip: await strip(page) };
  const inner = await page.evaluate(() => window.innerHeight);
  const [keyboard, pan] = [340, 300];
  const visible = { top: pan, bottom: pan + inner - keyboard };
  await page.evaluate(([h, top]) => window.__keyboard(h, top), [inner - keyboard, pan]);
  await settled(page);
  const d = await dialog.boundingBox();
  assert.ok(d.y >= visible.top - 0.5 && d.y + d.height <= visible.bottom + 0.5, `keyboard open: the dialog (${Math.round(d.y)}..${Math.round(d.y + d.height)}) is outside what is visible (${visible.top}..${visible.bottom})`);
  const centre = d.y + d.height / 2;
  assert.ok(Math.abs(centre - (visible.top + visible.bottom) / 2) <= 1, `keyboard open: the dialog is centred at ${centre}, not on what is visible (${(visible.top + visible.bottom) / 2})`);
  const field = await page.getByRole('textbox', { name: 'Name' }).boundingBox();
  assert.ok(field.y >= visible.top && field.y + field.height <= visible.bottom, 'keyboard open: the dialog’s field is off screen');
  const s = await strip(page);
  assert.ok(Math.abs(s.y - (pan + header)) <= 1, `keyboard open: the strip is at ${s.y}, not under the header at the visible top (${pan + header})`);
  await page.evaluate(() => window.__keyboard(null, 0));
  await settled(page);
  const after = { dialog: await dialog.boundingBox(), strip: await strip(page) };
  assert.deepEqual(after, before, 'keyboard closed: the dialog and strip are not back where they were');
}

export const MOBILE_CHROME_CHECKS = {
  theKeyboardHidesNeitherDialogNorStrip,
  theDrawerAndItsExplanationAreAboveTheStrip,
  aNetworkWatchRetryRaisesNoStrip,
  goingOfflineAndBackIsHeard,
  theAgentPageHasItsOwnWayBack,
};

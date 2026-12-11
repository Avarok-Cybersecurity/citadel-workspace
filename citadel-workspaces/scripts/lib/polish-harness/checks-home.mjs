import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';
import { fitProblems, smallTargets } from './mobile-fit-probe.mjs';
import { paintedContrast } from './painted-contrast.mjs';

/**
 * Home is the workspace's page with what is waiting above it, measured in the real shell
 * (scenarios-space-day, `node=root`): the catch-up strip stands between the tabs and the page's
 * heading, in the page's own column; each item is a whole button that opens the place it names (an
 * event opens the workspace's Calendar tab, in the pane already on screen); on a phone each is a 44px
 * target, nothing leaves the screen, and its words pass 4.5:1 as painted. A day with nothing waiting
 * draws nothing, and the page starts where it did. A new workspace shows its setup list instead: four
 * steps with real progress, each remaining one a 44px row, and "Create your first space" opens the
 * sidebar's own dialog, through the drawer on a phone.
 */
const engineOf = (page) => page.context().browser().browserType().name();
/** Safari's Tab stops at fields only unless Option is held (its "Press Tab to highlight each item" setting); the others stop at every control. */
export const tabKey = (page) => (engineOf(page) === 'webkit' ? 'Alt+Tab' : 'Tab');

/**
 * The text of a layer that reads worst against the pixels it is painted on: 4.5:1, or 3:1 for large text.
 * Pixels are read in Chromium only, as checks-look reads them: Playwright's WebKit does not paint what Safari shows.
 */
export async function assertReadsAsPainted(page, selector, what) {
  if (engineOf(page) !== 'chromium') return;
  const { texts } = await paintedContrast(page, selector);
  assert.ok(texts.length > 0, `${what} has no text to measure`);
  const need = (t) => (t.large ? 3 : 4.5);
  const worst = texts.reduce((w, t) => (t.ratio / need(t) < w.ratio / need(w) ? t : w));
  assert.ok(worst.ratio >= need(worst), `"${worst.text}" in ${what} is ${worst.ratio.toFixed(2)}:1 as painted, under ${need(worst)}:1`);
}
const home = (url, more = '') => `${url('space-day')}&tab=page&node=root${more}`;
/** The page's own heading; the space's bar holds the other h1. */
const PAGE_H1 = '[data-testid="office-layout"] .prose h1';
const heading = (page) => page.locator(PAGE_H1);

async function theStripStandsAboveThePage({ page, url, viewport }) {
  const phone = viewport.width < 500;
  await page.goto(home(url));
  await page.getByTestId('home-catch-up').waitFor();
  await page.getByRole('button', { name: /Importer capacity check/ }).waitFor();
  await settled(page);
  const m = await page.evaluate((h1) => {
    const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, height: b.height }; };
    const strip = document.querySelector('[data-testid="home-catch-up"]');
    return {
      strip: box(strip), tabs: box(document.querySelector('[data-testid="node-tab-row"]')), h1: box(document.querySelector(h1)),
      items: [...strip.querySelectorAll('button')].map((b) => ({ text: b.textContent, ...box(b), cut: b.scrollWidth > b.clientWidth + 1 })),
      columns: document.querySelectorAll('[data-testid="office-layout"] aside, [data-testid="home-top"] ~ aside').length,
    };
  }, PAGE_H1);
  assert.deepEqual(m.items.map((i) => i.text), ['2 new in Design sync', '2:00 PM Importer capacity check'], 'the strip lists what is waiting, unread before today');
  assert.ok(m.strip.top >= m.tabs.bottom && m.strip.bottom <= m.h1.top, `the strip (${Math.round(m.strip.top)}..${Math.round(m.strip.bottom)}) is not between the tabs (${Math.round(m.tabs.bottom)}) and the page's heading (${Math.round(m.h1.top)})`);
  assert.ok(Math.abs(m.strip.left - m.h1.left) <= 1, `the strip starts at ${Math.round(m.strip.left)}px, the page's heading at ${Math.round(m.h1.left)}px`);
  assert.equal(m.columns, 0, 'a column stands beside the page');
  for (const item of m.items) {
    assert.ok(item.left >= m.strip.left && item.right <= m.strip.right + 0.5, `"${item.text}" leaves the strip`);
    assert.ok(item.height >= (phone ? 43.5 : 35.5), `"${item.text}" is ${Math.round(item.height)}px tall`);
  }
  if (phone) {
    assert.deepEqual(await page.evaluate(fitProblems, 16), [], 'something on Home does not fit a phone');
    assert.deepEqual(await page.evaluate(smallTargets, ['[data-testid="home-top"]', 44]), []);
  }
  await assertReadsAsPainted(page, '[data-testid="home-catch-up"]', 'the catch-up strip');

  // By keyboard: the strip's buttons are tab stops in order, and Enter opens the place.
  await page.getByTestId('home-catch-up').getByRole('button', { name: /Design sync/ }).focus();
  await page.keyboard.press(tabKey(page));
  assert.match(await page.evaluate(() => document.activeElement.textContent), /Importer capacity check/, 'Tab does not go from one item to the next');
  await page.keyboard.press('Enter');
  await page.getByRole('tab', { name: /Calendar/, selected: true }).waitFor({ timeout: 3000 });
}

async function aQuietDayDrawsNothing({ page, url }) {
  await page.goto(home(url, '&quiet=1'));
  await heading(page).waitFor();
  // The roster and the unread stores answer within the scenario's first half second.
  await page.waitForTimeout(700);
  assert.equal(await page.getByTestId('home-top').count(), 0, 'Home draws a strip with nothing in it');
  const quiet = (await heading(page).boundingBox()).y;
  await page.goto(home(url));
  await page.getByTestId('home-catch-up').waitFor();
  const busy = (await heading(page).boundingBox()).y;
  assert.ok(busy > quiet + 40, `the heading is at ${Math.round(busy)}px with a strip above it and ${Math.round(quiet)}px without: the strip takes no room`);
}

async function aNewWorkspaceListsItsSetup({ page, url, viewport }) {
  const phone = viewport.width < 500;
  await page.goto(home(url, '&empty=1'));
  const list = page.getByTestId('home-setup');
  await list.waitFor();
  await settled(page);
  const m = await page.evaluate((h1) => {
    const list = document.querySelector('[data-testid="home-setup"]');
    const meter = list.querySelector('[data-testid="home-setup-meter"]');
    return {
      steps: [...list.querySelectorAll('[data-testid^="setup-step-"]')].map((s) => [s.dataset.testid.slice('setup-step-'.length), s.dataset.done, s.tagName, Math.round(s.getBoundingClientRect().height)]),
      meter: meter.getBoundingClientRect().width, filled: meter.firstElementChild.getBoundingClientRect().width,
      top: list.getBoundingClientRect().top, h1: document.querySelector(h1).getBoundingClientRect().top,
    };
  }, PAGE_H1);
  assert.deepEqual(m.steps.map(([id, done, tag]) => [id, done, tag]), [['name', 'true', 'DIV'], ['space', 'false', 'BUTTON'], ['invite', 'false', 'BUTTON'], ['home', 'false', 'BUTTON']]);
  assert.ok(m.steps.every(([, , , height]) => height >= 44), `a setup step is ${Math.min(...m.steps.map((s) => s[3]))}px tall`);
  assert.ok(m.meter >= 80 && Math.abs(m.filled / m.meter - 0.25) < 0.02, `the progress bar is ${Math.round(m.meter)}px wide with ${Math.round(m.filled)}px filled, for 1 of 4`);
  assert.ok(m.top < m.h1, 'the setup list is under the page it introduces');
  if (phone) assert.deepEqual(await page.evaluate(fitProblems, 16), [], 'something on a new workspace\'s Home does not fit a phone');
  await assertReadsAsPainted(page, '[data-testid="home-setup"]', 'the setup list');

  // The step is the sidebar's own "+": the same dialog, reached through the drawer on a phone.
  await page.getByTestId('setup-step-space').click();
  await page.getByRole('dialog').filter({ has: page.getByRole('textbox') }).first().waitFor({ timeout: 5000 });
}

export const HOME_CHECKS = { theStripStandsAboveThePage, aQuietDayDrawsNothing, aNewWorkspaceListsItsSetup };

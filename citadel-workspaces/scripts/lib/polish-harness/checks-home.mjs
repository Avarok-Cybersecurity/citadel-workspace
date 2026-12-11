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

/**
 * The setup list can be hidden: its own button, a real control of at least 24px (44px on a phone) whose
 * words fit on one line beside the sentence or under it, takes the list away and the page starts higher.
 * The sentence no longer says the list stays until it is done. An established workspace (the busy day)
 * never draws the list at all.
 */
async function theSetupListCanBeHidden({ page, url, viewport }) {
  const phone = viewport.width < 500;
  await page.goto(home(url, '&empty=1'));
  const list = page.getByTestId('home-setup');
  await list.waitFor();
  await settled(page);
  const hide = page.getByRole('button', { name: 'Hide this list' });
  const m = await hide.evaluate((b) => { const r = b.getBoundingClientRect(); const l = b.closest('[data-testid="home-setup"]').getBoundingClientRect(); return { w: r.width, h: r.height, inside: r.left >= l.left && r.right <= l.right + 0.5, cut: b.scrollWidth > b.clientWidth + 1, lines: Math.round(r.height / parseFloat(getComputedStyle(b).lineHeight)) }; });
  assert.ok(m.inside && !m.cut, 'the hide button leaves the list or is cut');
  assert.ok(m.h >= 31.5 && m.w >= 24, `the hide button is ${Math.round(m.w)}x${Math.round(m.h)}px`);
  assert.doesNotMatch(await list.innerText(), /stays here until/, 'the list still says it stays until it is done');
  if (phone) assert.deepEqual(await page.evaluate(fitProblems, 16), [], 'the list with its hide button does not fit a phone');
  const before = (await heading(page).boundingBox()).y;
  await hide.focus();
  await page.keyboard.press('Enter');
  await list.waitFor({ state: 'detached', timeout: 3000 });
  const after = (await heading(page).boundingBox()).y;
  assert.ok(after < before - 100, `the heading is at ${Math.round(after)}px without the list and ${Math.round(before)}px with it`);

  await page.goto(home(url));
  await page.getByTestId('home-catch-up').waitFor();
  assert.equal(await page.getByTestId('home-setup').count(), 0, 'an established workspace is shown the setup list');
}

/**
 * On Home the sidebar marks one place, "Home", and lists the spaces directly under "Spaces": there is
 * no row for the workspace beside it (the two were both highlighted and went to the same place). The
 * workspace's own menu is beside the heading, drawn without a pointer over it. With a space open the
 * workspace is the first row of the card that holds the path back.
 */
async function theSidebarOnHomeListsTheSpaces({ page, url, viewport }) {
  const phone = viewport.width < 500;
  const open = async (where) => {
    await page.goto(where);
    if (phone) await page.getByTestId('sidebar-toggle').click();
    await page.getByRole('tree', { name: 'Workspace hierarchy' }).waitFor();
    await settled(page);
  };
  await open(home(url));
  const m = await page.evaluate(() => {
    const nav = document.querySelector('nav[aria-label="Workspace navigation"]');
    const tree = nav.querySelector('[role="tree"]');
    const menu = nav.querySelector('[data-testid="workspace-actions"] button');
    const box = menu?.getBoundingClientRect();
    return {
      current: [...nav.querySelectorAll('[aria-current="page"]')].map((el) => el.dataset.testid),
      selected: tree.querySelectorAll('[aria-selected="true"]').length,
      root: nav.querySelectorAll('[data-testid="tree-node-workspace-root"]').length,
      rows: [...tree.querySelectorAll('[role="treeitem"][data-testid^="tree-node-"]')].map((el) => [el.getAttribute('aria-label'), el.getAttribute('aria-level')]),
      headingBottom: nav.querySelector('[data-testid="hierarchy-section"] [data-sidebar="group-label"]').getBoundingClientRect().bottom,
      firstRowTop: tree.querySelector('[role="treeitem"]').getBoundingClientRect().top,
      menu: menu ? { name: menu.getAttribute('aria-label'), opacity: getComputedStyle(menu).opacity, w: box.width, h: box.height } : null,
    };
  });
  assert.deepEqual(m.current, ['sidebar-home'], 'more or other than "Home" is marked as the page on screen');
  assert.equal(m.selected, 0, 'a row of the tree is selected on Home');
  assert.equal(m.root, 0, 'the workspace has a row of its own on Home');
  assert.deepEqual(m.rows, [['Design', '2'], ['Engineering', '2'], ['Operations', '2']], 'the spaces are not listed directly under the heading');
  assert.ok(m.firstRowTop - m.headingBottom < 24, `the first space is ${Math.round(m.firstRowTop - m.headingBottom)}px under "Spaces": something stands between them`);
  assert.ok(m.menu !== null && m.menu.name === 'Actions for Tidewater Labs', 'the workspace\'s menu is not beside the heading');
  assert.equal(m.menu.opacity, '1', 'the workspace\'s menu waits for a pointer over it');
  // This context has a fine pointer at either width; a touch screen's 44px is theTouchTargets...'s to measure (checks-controls).
  const floor = 24;
  assert.ok(m.menu.w >= floor - 0.5 && m.menu.h >= floor - 0.5, `the workspace's menu is ${Math.round(m.menu.w)}x${Math.round(m.menu.h)}px, under ${floor}px`);

  await open(`${url('space-day')}&tab=chat&node=rel`);
  const deep = await page.evaluate(() => ({
    stack: [...document.querySelectorAll('[data-testid="tree-ancestor-stack"] [role="treeitem"]')].map((el) => el.getAttribute('aria-label')),
    menus: document.querySelectorAll('[data-testid="workspace-actions"]').length,
    current: [...document.querySelectorAll('nav[aria-label="Workspace navigation"] [aria-current="page"]')].map((el) => el.getAttribute('aria-label') ?? el.dataset.testid),
  }));
  assert.deepEqual(deep.stack, ['Tidewater Labs', 'Engineering'], 'a space two levels down does not show the workspace and its parent above it');
  assert.equal(deep.menus, 0, 'the workspace\'s menu is beside the heading while the workspace has a row');
  assert.deepEqual(deep.current, ['Platform reliability']);
}

export const HOME_CHECKS = { theSidebarOnHomeListsTheSpaces, theStripStandsAboveThePage, aQuietDayDrawsNothing, aNewWorkspaceListsItsSetup, theSetupListCanBeHidden };

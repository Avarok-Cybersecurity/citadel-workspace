import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { settled } from './checks-controls.mjs';
import { LOOKS } from './checks-desktop.mjs';

/**
 * The Task Manager in its window and on a phone: every page of it fits with nothing cut off and passes
 * axe at AA, its graph and the edges of its controls stand out 3:1, a phone's targets are 44px, and it
 * holds from 320 to 2576 px. What is not measured says so and is never a zero; the desktop's row stays
 * on top whatever the order; rows, pages, search and details go by keys; what is thrown away is asked
 * about first; and nothing is asked of the agent while it is not on screen.
 */
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const PAGES = ['mem', 'cpu', 'disk', 'net', 'gpu', 'work'];
export const phoneOf = (viewport) => viewport.width < 768;
const askedOf = (page) => page.evaluate(() => Number(document.documentElement.dataset.asked ?? '0'));
const rowsOf = (page) => page.locator('.tm-rb').evaluateAll((all) => all.map((el) => el.getAttribute('aria-label')));
const focusedRow = (page) => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? null);

export async function open(page, url, more = '') {
  await page.goto(`${url('desk-task-manager')}${more}`);
  await page.getByTestId('task-manager').waitFor();
  await page.locator('.tm-tiles, .tm-page').first().waitFor();
}

/** What lies outside the window, and words cut off that no title says whole. */
const measure = (phone) => {
  const root = document.querySelector('[data-testid="task-manager"]');
  const edge = root.getBoundingClientRect();
  const seen = [...root.querySelectorAll('button, input, b, span, dt, dd, p, h3, svg, .tm-c')].filter((el) => el.getClientRects().length > 0 && el.closest('.sr-only, .tm-scrim') === null);
  const told = (el) => el.closest('[title]') !== null || el.closest('.tm-nm, .tm-dn, .tm-cn, .tm-gcap') !== null;
  const out = seen.filter((el) => { const b = el.getBoundingClientRect(); return b.left < edge.left - 1 || b.right > edge.right + 1 || (el.tagName !== 'svg' && el.scrollWidth - el.clientWidth > 1 && getComputedStyle(el).overflowX !== 'visible' && !told(el)); });
  const small = phone ? [...root.querySelectorAll('button, [role="tab"]')].filter((el) => !el.classList.contains('tm-scrim')).filter((el) => { const b = el.getBoundingClientRect(); return b.width > 0 && (b.height < 43.5 || b.width < 43.5); }) : [];
  const name = (el) => `${el.className?.baseVal ?? el.className} "${el.textContent.slice(0, 24)}"`;
  return { out: out.map(name), small: small.map(name), sideways: Math.max(root.scrollWidth - root.clientWidth, document.documentElement.scrollWidth - document.documentElement.clientWidth) };
};
export async function fits(page, phone, where) {
  await settled(page);
  const m = await page.evaluate(measure, phone);
  assert.deepEqual(m.out, [], `${where}: outside the window or cut off`);
  assert.deepEqual(m.small, [], `${where}: under 44px`);
  assert.ok(m.sideways <= 1, `${where}: scrolls sideways by ${m.sideways}px`);
}
export async function clean(page, where) {
  const { violations } = await new AxeBuilder({ page }).include('[data-testid="task-manager"]').withTags(WCAG).analyze();
  assert.deepEqual(violations.map((v) => `${v.id} at ${v.nodes.slice(0, 2).map((n) => n.target).join(', ')}`), [], where);
}

async function everyPageOfTheTaskManagerReads({ page, url, viewport }) {
  const phone = phoneOf(viewport);
  await open(page, url, '&look=ledge');
  await page.waitForFunction(() => (document.querySelector('.tm-plot path[data-line]')?.getAttribute('d') ?? '') !== '');
  for (const id of PAGES) {
    await page.getByTestId(`tm-tile-${id}`).click();
    await fits(page, phone, id);
    if (['mem', 'gpu', 'work'].includes(id)) await clean(page, id);
  }
  if (phone) await page.getByTestId('tm-card').nth(1).click(); else await page.locator('.tm-rb').nth(1).dblclick();
  await page.getByTestId('tm-details').waitFor();
  await fits(page, phone, 'details');
  await clean(page, 'details');
}

/** What is not text and still has to be told apart: 3:1 against what it stands on. */
async function theTaskManagersLinesStandOut({ page, url, viewport }) {
  for (const look of LOOKS) {
    await open(page, url, `&look=${look}`);
    await page.waitForFunction(() => (document.querySelector('.tm-plot path[data-line]')?.getAttribute('d') ?? '') !== '');
    await settled(page);
    const ratios = await page.evaluate(() => {
      const dot = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const rgb = (css) => { dot.clearRect(0, 0, 1, 1); dot.fillStyle = css; dot.fillRect(0, 0, 1, 1); return [...dot.getImageData(0, 0, 1, 1).data]; };
      const light = ([r, g, b]) => [r, g, b].map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
      const against = (a, b) => { const [x, y] = [light(rgb(a)), light(rgb(b))].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
      const behind = (el) => { for (let at = el; at !== null; at = at.parentElement) { const c = getComputedStyle(at).backgroundColor; if (rgb(c)[3] === 255) return c; } return '#fff'; };
      const of = (selector, property) => { const el = document.querySelector(selector); return el === null ? null : [selector, against(getComputedStyle(el)[property], behind(el.parentElement))]; };
      return [of('.tm-plot path[data-line]', 'stroke'), of('.tm-find', 'borderTopColor'), of('.tm-tile[aria-selected="true"] .tm-ti', 'backgroundColor')].filter((r) => r !== null);
    });
    assert.ok(ratios.length >= (phoneOf(viewport) ? 2 : 3), 'nothing was measured');
    for (const [what, ratio] of ratios) assert.ok(ratio >= 3, `${what} in ${look} stands out ${ratio.toFixed(2)}:1`);
  }
}

async function theTaskManagerFitsEveryWidth({ page, url, viewport }) {
  for (const width of phoneOf(viewport) ? [320, 390, 640] : [768, 1280, 2576]) {
    await page.setViewportSize({ width, height: 800 });
    await open(page, url, '&look=ledge&size=max');
    await fits(page, width < 768, `${width}px`);
  }
  if (phoneOf(viewport)) return;
  await page.setViewportSize(viewport);
  for (const size of ['390,560', '640,560', '800,600']) {
    await open(page, url, `&look=classic&size=${size}`);
    await fits(page, false, `a window of ${size}`);
  }
}
theTaskManagerFitsEveryWidth.colourBlind = true;

/** In a window with little height (a desktop inside its page, on a small screen) the apps are still listed, and the foot is a scroll away. */
async function aShortWindowStillListsItsApps({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  for (const width of [1280, 1010, 800]) {
    const size = `${width}x400`;
    await page.setViewportSize({ width, height: 400 });
    await open(page, url, '&look=classic&size=max');
    await settled(page);
    const height = (await page.getByTestId('task-manager').boundingBox()).height;
    assert.ok(height > 200 && height < 340, `the window is ${height}px high, so this says nothing about a short one`);
    const whole = await page.evaluate(() => [...document.querySelectorAll('.tm-rb')].filter((row) => { const b = row.getBoundingClientRect(); return [b.top + 2, b.bottom - 2].every((y) => document.elementFromPoint(b.left + b.width / 2, y) === row); }).length);
    assert.ok(whole >= 3, `a window of ${size} lists ${whole} rows`);
    await page.getByTestId('tm-foot').locator('.tm-src').last().scrollIntoViewIfNeeded();
    const [foot, root] = [await page.getByTestId('tm-foot').boundingBox(), await page.getByTestId('task-manager').boundingBox()];
    assert.ok(foot.y + foot.height <= root.y + root.height + 1, `a window of ${size}: the foot cannot be reached`);
    await fits(page, false, `a window of ${size}`);
  }
}
aShortWindowStillListsItsApps.colourBlind = true;

async function whatIsNotMeasuredIsNeverAZero({ page, url, viewport }) {
  await open(page, url, '&agent=older&storage=off&heap=none&apps=none');
  await page.waitForFunction((tiles) => document.querySelectorAll('.tm-tv[data-measured="false"]').length === tiles && ![...document.querySelectorAll('.tm-tv')].some((el) => !['Not measured', 'Not reported', 'No figure yet'].includes(el.textContent)), PAGES.length, { timeout: 5000 });
  assert.equal(await askedOf(page), 0, 'an agent that cannot answer is asked');
  const cells = await page.locator(phoneOf(viewport) ? '.tm-cv' : '.tm-r:not([data-kind="suspended"]) .tm-c').allTextContents();
  // What a suspended app handed over is this page's own to know, whatever nobody else measures.
  const wrong = cells.filter((c) => /\d/.test(c) && !c.startsWith('≥'));
  assert.ok(cells.length > 6, 'there are no cells');
  assert.deepEqual(wrong, [], 'a figure stands where nothing was measured');
  await page.getByTestId('tm-graph-box').getByText('Not measured').waitFor();
  await page.getByTestId('tm-tile-disk').click();
  await page.getByText('Server storage is turned off on this server.').waitFor();
  await open(page, url, '&storage=waiting');
  assert.equal(await page.getByTestId('tm-tile-disk').locator('.tm-tv').textContent(), 'No figure yet');
}
whatIsNotMeasuredIsNeverAZero.colourBlind = true;

async function theTaskManagerGoesByKeys({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  await open(page, url);
  const rows = await rowsOf(page);
  assert.equal(rows[0], 'The desktop, Incident desk');
  await page.locator('.tm-rb').first().focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction((name) => document.activeElement?.getAttribute('aria-label') === name, rows[1]);
  await page.keyboard.press('End');
  await page.waitForFunction((name) => document.activeElement?.getAttribute('aria-label') === name, rows[rows.length - 1]);
  await page.keyboard.press('Enter');
  await page.getByTestId('tm-details').waitFor();
  await page.keyboard.press('Escape');
  await page.getByTestId('tm-details').waitFor({ state: 'detached' });
  assert.equal(await focusedRow(page), rows[rows.length - 1], 'the keyboard is not where it was');
  await page.keyboard.press('3');
  await page.locator('[data-testid="tm-tile-disk"][aria-selected="true"]').waitFor();
  await page.getByRole('columnheader', { name: 'App' }).getByRole('button').click();
  const [top, ...rest] = await rowsOf(page);
  const running = rest.filter((n) => !n.endsWith('suspended'));
  assert.equal(top, 'The desktop, Incident desk', 'the desktop left the top');
  assert.deepEqual(running, [...running].sort((a, b) => a.localeCompare(b)), 'the rows are not in the order of their names');
  await page.locator('.tm-rb').first().focus();
  await page.keyboard.press('/');
  await page.keyboard.type('sup 2');
  assert.equal(await page.getByTestId('tm-search').inputValue(), 'sup 2', 'what was typed went elsewhere');
  await page.getByText('Nothing matches “sup 2”').waitFor();
  await page.keyboard.press('Escape');
  await page.waitForFunction((n) => document.querySelectorAll('.tm-rb').length === n, rows.length);
}
theTaskManagerGoesByKeys.colourBlind = true;

async function anAppThatDoesNotAnswerSaysSo({ page, url, viewport }) {
  const phone = phoneOf(viewport);
  for (const look of LOOKS) {
    await open(page, url, `&silent&look=${look}`);
    await page.getByTestId('tm-tile-cpu').click();
    const said = phone ? page.locator('.tm-card[data-silent="true"]') : page.locator('.tm-flag[data-silent]');
    await said.waitFor();
    assert.ok((await said.textContent()).includes('Not answering · 1 s'));
    assert.equal(await said.count(), 1, 'an app that answers is said not to');
    await fits(page, phone, `not answering in ${look}`);
    await clean(page, `not answering in ${look}`);
  }
  if (phone) await page.locator('.tm-card[data-silent="true"]').click(); else await page.locator('.tm-rb[aria-label$="Not answering · 1 s"]').dblclick();
  await page.getByTestId('tm-details').getByText('It has been inside one call for 1 s').waitFor();
}

async function throwingAwayIsAskedAboutFirst({ page, url, viewport }) {
  const phone = phoneOf(viewport);
  await open(page, url, '&look=ledge');
  const offer = phone ? page.getByTestId('tm-card').filter({ hasText: 'Offer letter' }) : page.locator('.tm-rb[aria-label*="Offer letter"]');
  await offer.click();
  if (phone) await page.getByTestId('tm-act-throw').click(); else await page.keyboard.press('Delete');
  const ask = page.getByTestId('tm-ask');
  await ask.waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Keep it', 'the first press would throw it away');
  for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(() => document.activeElement?.closest('[data-testid="tm-ask"]') !== null), 'the keyboard left the question');
  await fits(page, phone, 'the question');
  await clean(page, 'the question');
  await page.keyboard.press('Escape');
  await ask.waitFor({ state: 'detached' });
  if (phone) await page.getByTestId('tm-act-throw').click(); else await page.keyboard.press('Delete');
  await ask.waitFor();
  const inside = await ask.boundingBox();
  const whole = await page.getByTestId('task-manager').boundingBox();
  await page.mouse.click(whole.x + 20, whole.y + 20);
  await ask.waitFor({ state: 'detached' });
  assert.ok(inside.y > whole.y + 20, 'what was pressed is not outside the question');
  assert.equal(await page.getByTestId('tm-tile-mem').count() === 0 || await page.getByTestId('tm-tile-mem').getAttribute('aria-selected') === 'true', true, 'the press went through to what is under it');
  assert.equal(await page.getByTestId('tasks-did').textContent(), '', 'keeping it did something');
  if (phone) await page.getByTestId('tm-act-throw').click(); else await page.keyboard.press('Delete');
  await page.getByTestId('tm-throw').click();
  assert.equal(await page.getByTestId('tasks-did').textContent(), 'drop Offer letter');
  await offer.waitFor({ state: 'detached' });
}

async function theTaskManagerAsksOnlyWhileItIsOnScreen({ page, url }) {
  await open(page, url);
  await page.waitForFunction(() => Number(document.documentElement.dataset.asked ?? 0) >= 2);
  const from = await askedOf(page);
  await page.waitForTimeout(3000);
  const inThree = (await askedOf(page)) - from;
  assert.ok(inThree >= 1 && inThree <= 4, `the agent was asked ${inThree} times in three seconds`);
  const hide = (display) => page.evaluate((d) => { document.querySelector('[data-testid="task-manager"]').style.display = d; }, display);
  await hide('none');
  await page.waitForTimeout(400);
  const before = await askedOf(page);
  await page.waitForTimeout(2300);
  assert.equal(await askedOf(page), before, 'the agent is asked while the Task Manager is not on screen');
  await hide('');
  await page.waitForFunction((n) => Number(document.documentElement.dataset.asked) > n, before, { timeout: 3000 });
}
theTaskManagerAsksOnlyWhileItIsOnScreen.colourBlind = true;

export const TASK_MANAGER_CHECKS = { everyPageOfTheTaskManagerReads, theTaskManagersLinesStandOut, theTaskManagerFitsEveryWidth, aShortWindowStillListsItsApps, whatIsNotMeasuredIsNeverAZero, theTaskManagerGoesByKeys, anAppThatDoesNotAnswerSaysSo, throwingAwayIsAskedAboutFirst, theTaskManagerAsksOnlyWhileItIsOnScreen };

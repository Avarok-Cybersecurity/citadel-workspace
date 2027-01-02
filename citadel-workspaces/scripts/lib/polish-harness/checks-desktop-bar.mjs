import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { settled } from './checks-controls.mjs';

/**
 * The desktop's one bar and its notch, in every look: the notch is as high as the bar and no line
 * is drawn round or under either; the menus are reached by key and never stand under the notch;
 * a window that fills the desktop has its name and its buttons in the bar; and a phone has the
 * same menus in a sheet.
 */
const LOOKS = ['classic', 'ledge', 'altitude'];
const phoneOf = (viewport) => viewport.width < 768;
const open = async (page, url, scenario, look, more = '') => {
  await page.goto(`${url(scenario)}&look=${look}${more}`);
  await page.locator('[data-testid="desk"], [data-testid="desk-phone"]').waitFor();
  await settled(page);
};
const inBar = (page) => page.evaluate(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { what: el.getAttribute('aria-label') ?? el.textContent.trim(), x: r.x, y: r.y, r: r.right, b: r.bottom, h: r.height }; };
  const bar = document.querySelector('[data-testid="desk-bar"]');
  return { bar: box(bar), notch: box(document.querySelector('[data-testid="desk-notch"]')), held: [...bar.querySelectorAll('button, input, time')].filter((el) => el.closest('.desk-notch') === null && el.getBoundingClientRect().width > 0).map(box), titles: [...bar.querySelectorAll('[role="menuitem"]')].map((el) => el.textContent.trim()) };
});
/** Nothing the bar holds lies under the notch, on something else, or outside the bar. */
function apart(m, where) {
  for (const it of m.held) {
    assert.ok(it.r <= m.notch.x + 0.5 || it.x >= m.notch.r - 0.5, `${where}: "${it.what}" lies under the notch`);
    assert.ok(it.x >= m.bar.x - 0.5 && it.r <= m.bar.r + 0.5 && it.y >= m.bar.y - 0.5 && it.b <= m.bar.b + 0.5, `${where}: "${it.what}" leaves the bar`);
  }
  m.held.forEach((a, i) => m.held.slice(i + 1).forEach((b) => assert.ok(a.r <= b.x + 1.5 || b.r <= a.x + 1.5, `${where}: "${a.what}" lies on "${b.what}"`)));
}

async function theNotchIsAsHighAsTheBarAndHasNoLine({ page, url, viewport }) {
  if (phoneOf(viewport)) return 'a phone has the notch at the head of the ground, with no bar beside it';
  for (const look of LOOKS) for (const more of ['', '&shared']) {
    await open(page, url, 'desk-two-windows', look, more);
    const m = await inBar(page);
    // Altitude's bar is drawn as two plates, and the notch ends where they do; in the others the whole row is the bar.
    const end = look === 'altitude' ? await page.locator('.desk-bar-side').first().evaluate((el) => el.getBoundingClientRect().bottom) : m.bar.b;
    assert.ok(Math.abs(m.notch.b - end) <= 0.1 && Math.abs(m.notch.y - m.bar.y) <= 0.1, `${look}${more}: the notch is from ${m.notch.y} to ${m.notch.b}, the bar from ${m.bar.y} to ${end}`);
    apart(m, look);
    const ends = await page.evaluate(() => { const n = document.querySelector('[data-testid="desk-notch"]').getBoundingClientRect(); return { left: document.querySelector('.desk-notch-mark').getBoundingClientRect().x - n.x, right: n.right - document.querySelector('.desk-notch-top').lastElementChild.getBoundingClientRect().right }; });
    assert.ok(Math.abs(ends.left - ends.right) <= 0.5, `${look}${more}: ${ends.left}px before the mark and ${ends.right}px after the last word`);
    const lines = await page.evaluate(() => ['[data-testid="desk-bar"]', '[data-testid="desk-notch"]', '.desk-notch-slot'].flatMap((at) => { const s = getComputedStyle(document.querySelector(at)); return [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth, s.outlineStyle === 'none' ? '0px' : s.outlineWidth].filter((w) => w !== '0px').concat(s.boxShadow === 'none' ? [] : [s.boxShadow]); }));
    assert.deepEqual(lines, [], `${look}${more}: a line round the bar or the notch`);
    // As painted: straight down through the notch's last rows it is black, apart from the light a shared desktop has inside them.
    const px = await page.screenshot({ clip: { x: Math.round(m.notch.x) + 20, y: m.notch.b - 1, width: 1, height: 1 } });
    assert.equal(await blackest(page, px), true, `${look}${more}: the notch's last row is not black`);
  }
  return undefined;
}
/** Whether a one-pixel picture is black. */
const blackest = (page, png) => page.evaluate(async (src) => {
  const image = new Image(); image.src = src; await image.decode();
  const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
  pen.drawImage(image, 0, 0);
  return [...pen.getImageData(0, 0, 1, 1).data].slice(0, 3).every((c) => c <= 6);
}, `data:image/png;base64,${png.toString('base64')}`);

async function theBarsMenusAreReachedByKey({ page, url, viewport }) {
  if (phoneOf(viewport)) return 'a phone has the sheet';
  for (const look of LOOKS) {
    await open(page, url, 'desk-ground-creates', look);
    assert.deepEqual((await inBar(page)).titles, ['Desktop', 'New', 'View', 'Go', 'Window'], `${look}: the desktop's menus`);
    await page.keyboard.press('F10');
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'desk-bar-title-desktop');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await page.getByTestId('desk-bar-menu-view').waitFor();
    await settled(page);
    const menu = await page.getByTestId('desk-bar-menu-view').boundingBox();
    const title = await page.getByTestId('desk-bar-title-view').boundingBox();
    assert.ok(menu.y >= title.y + title.height - 1 && menu.y - title.y - title.height <= 12, `${look}: the menu starts at ${menu.y}, its title ends at ${title.y + title.height}`);
    const axe = await new AxeBuilder({ page }).include('.desk').analyze();
    assert.deepEqual(axe.violations.map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 120)}`), [], `${look}: with a menu open`);
    // The next menu from inside this one.
    await page.keyboard.press('ArrowRight');
    await page.getByTestId('desk-bar-menu-go').waitFor();
    await page.keyboard.press('Escape');
    await page.getByTestId('desk-bar-menu-go').waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'desk-bar-title-go', `${look}: Escape did not put the keyboard back on the title`);
  }
  await page.getByTestId('desk-bar-title-view').click();
  await page.getByTestId('desk-bar-look').click();
  await page.getByTestId('desk-bar-look-classic').click();
  await page.locator('[data-testid="desk"][data-look="classic"]').waitFor();
  return undefined;
}

async function aMaximisedWindowHasItsButtonsInTheBar({ page, url, viewport }) {
  if (phoneOf(viewport)) return 'a phone shows one window at a time';
  for (const look of LOOKS) {
    await open(page, url, 'desk-one-window', look);
    await page.getByRole('button', { name: 'Maximise Kanban' }).click();
    await page.locator('[data-testid="desk-bar"][data-merged="true"]').waitFor();
    await settled(page);
    const m = await inBar(page);
    apart(m, `${look}, one window filling it`);
    assert.deepEqual(m.titles, ['Kanban', 'Window'], `${look}: the bar's titles`);
    const win = await page.getByTestId('desk-window-1').evaluate((el) => { const r = el.getBoundingClientRect(); const bar = el.querySelector('.desk-titlebar').getBoundingClientRect(); return { y: r.y, x: r.x, w: r.width, bar: bar.height }; });
    assert.deepEqual([Math.round(win.y - m.bar.b), win.x, win.w, win.bar], [0, 0, viewport.width, 0], `${look}: a second row, or a window that does not start under the bar`);
    // A double click on the empty bar is the way back; then the keys do the same.
    await page.mouse.dblclick(m.notch.r + 30, m.bar.y + m.bar.h / 2);
    await page.locator('[data-testid="desk-bar"][data-merged="false"]').waitFor();
    await page.keyboard.press('Alt+ArrowUp');
    await page.locator('[data-testid="desk-bar"][data-merged="true"]').waitFor();
    await page.keyboard.press('Alt+KeyM');
    await page.getByTestId('desk-window-1').waitFor({ state: 'hidden' });
    assert.ok((await inBar(page)).titles.includes('View'), `${look}: with no window in front the bar is not the desktop's`);
  }
  return undefined;
}

async function theNotchOpensOntoWhereThisIs({ page, url, viewport }) {
  for (const look of LOOKS) {
    await open(page, url, 'desk-ground', look);
    await page.getByTestId('desk-notch-place').click();
    await page.getByTestId('desk-notch-body').waitFor();
    await settled(page);
    const axe = await new AxeBuilder({ page }).include('[data-testid="desk-notch"]').analyze();
    assert.deepEqual(axe.violations.map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 120)}`), [], `${look}: the open notch`);
    await page.getByTestId('desk-notch-share-row').click();
    await page.locator('[data-testid="desk-notch"][data-live="true"]').waitFor();
    assert.match(await page.getByTestId('desk-notch-share-row').innerText(), /Sharing is on/);
    const edge = await page.evaluate(() => { const n = document.querySelector('[data-testid="desk-notch"]').getBoundingClientRect(); const e = document.querySelector('.desk-notch-edge').getBoundingClientRect(); return { in: e.x > n.x && e.right < n.right && e.bottom < n.bottom, over: n.right <= innerWidth && n.x >= 0 }; });
    assert.deepEqual(edge, { in: true, over: true }, `${look}: the light is not inside the notch`);
    await page.keyboard.press('Escape');
    await page.getByTestId('desk-notch-body').waitFor({ state: 'detached' });
    await page.getByTestId('desk-notch-place').click();
    await page.getByTestId('desk-notch-step').first().click();
    assert.equal(await page.getByTestId('desk-went').textContent(), 'hw', `${look}: the path's first step`);
    if (phoneOf(viewport)) {
      const small = await page.getByTestId('desk-notch').locator('button').evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().height < 44).map((el) => el.getAttribute('aria-label') ?? el.textContent));
      assert.deepEqual(small, [], `${look}: under 44px on a phone`);
    }
  }
}

async function aPhoneHasTheMenusInASheet({ page, url, viewport }) {
  if (!phoneOf(viewport)) return 'the bar has the menus';
  for (const look of LOOKS) {
    await open(page, url, 'desk-one-window', look);
    await page.getByTestId('desk-phone-menus').click();
    const sheet = page.getByTestId('desk-menu-sheet');
    await sheet.waitFor();
    await settled(page);
    // Opened by a press, it rings no row; the keyboard is in it, and Tab reaches the first.
    assert.equal(await sheet.evaluate((el) => el === document.activeElement && getComputedStyle(el).outlineStyle), 'none', `${look}: a row is ringed after a press`);
    const box = await sheet.boundingBox();
    assert.ok(Math.abs(box.y + box.height - viewport.height) <= 1 && box.width === viewport.width, `${look}: the sheet is at ${JSON.stringify(box)}`);
    assert.ok((await sheet.locator('button').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))).every((h) => h >= 44), `${look}: a row under 44px`);
    const axe = await new AxeBuilder({ page }).include('[data-testid="desk-menu-sheet"]').analyze();
    assert.deepEqual(axe.violations.map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 120)}`), [], `${look}: the sheet`);
    await page.getByTestId('desk-sheet-close-all').click();
    await sheet.waitFor({ state: 'detached' });
    await page.getByTestId('desk-notch').waitFor();
  }
  return undefined;
}

export const DESKTOP_BAR_CHECKS = { theNotchIsAsHighAsTheBarAndHasNoLine, theBarsMenusAreReachedByKey, aMaximisedWindowHasItsButtonsInTheBar, theNotchOpensOntoWhereThisIs, aPhoneHasTheMenusInASheet };

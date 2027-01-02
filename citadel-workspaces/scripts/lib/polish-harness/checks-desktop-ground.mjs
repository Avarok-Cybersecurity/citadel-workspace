import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';
import { newParityContext } from '../ci-parity.mjs';

/**
 * The icons on a desktop's ground, in a real browser and measured by their boxes: none over another
 * and none outside; one press chooses, two open, a tap opens; a held icon shows the place it lands
 * in and lands there, with everything chosen; a band and the keys choose and move; and a desktop
 * made smaller, or drawn in another look, keeps every icon in it and gives the places back.
 */
const phoneOf = (viewport) => viewport.width < 768;
const CSV = 'file:budget.csv';
const icon = (page, key) => page.locator(`[data-key="${key}"]`);
const opened = (page) => page.getByTestId('desk-opened').textContent();
const near = (a, b) => Math.abs(a.x - b.x) <= 1 && Math.abs(a.y - b.y) <= 1;

/** The desktop is told its size after the page has it: until then its icons stand where the last size had them. */
const laidOut = (page) => page.waitForFunction(() => {
  const room = document.querySelector('.desk-room'), at = room.getBoundingClientRect();
  return room.dataset.scrolls === 'true' || [...room.querySelectorAll('[data-testid="desk-icon"]')].every((el) => { const r = el.getBoundingClientRect(); return r.right <= at.right && r.bottom <= at.bottom; });
});

export async function ground(page, url, scenario = 'desk-ground', rest = '') {
  await page.goto(`${url(scenario)}${rest}`);
  await page.getByTestId('desk-icon').first().waitFor();
  // The bars take their height from their text, so the ground has its size once the fonts are in.
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await settled(page);
  await laidOut(page);
}
export const chosen = (page) => page.locator('[data-testid="desk-icon"][aria-selected="true"]').evaluateAll((els) => els.map((el) => el.dataset.key).sort());
const boxes = (page) => page.evaluate(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { key: el.dataset.key, x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; };
  return { room: box(document.querySelector('.desk-room')), scrolls: document.querySelector('.desk-room').dataset.scrolls === 'true', icons: [...document.querySelectorAll('[data-testid="desk-icon"]')].map(box) };
});
function apart({ room, scrolls, icons }, when) {
  assert.ok(icons.length >= 12, `${when}: only ${icons.length} icons are drawn`);
  for (const [i, a] of icons.entries()) {
    assert.ok(a.w >= 44 && a.h >= 44, `${when}: ${a.key} is ${a.w}x${a.h}`);
    assert.ok(a.x >= room.x && a.right <= room.right && a.y >= room.y && (scrolls || a.bottom <= room.bottom), `${when}: ${a.key} is outside the desktop`);
    for (const b of icons.slice(i + 1)) assert.ok(a.right <= b.x || b.right <= a.x || a.bottom <= b.y || b.bottom <= a.y, `${when}: ${a.key} is over ${b.key}`);
  }
}
/** Every line of every name is drawn whole: what does not fit ends in an ellipsis, never in half a letter. */
async function namesAreWhole(page, when) {
  const cut = await page.locator('.desk-room .desk-icon-label').evaluateAll((labels) => labels.flatMap((label) => {
    const box = label.getBoundingClientRect();
    const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
    const over = [];
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const range = document.createRange(); range.selectNodeContents(node);
      // Lines past the second are not drawn: the second ends in the browser's own ellipsis.
      for (const line of range.getClientRects()) if (line.top < box.bottom - 4 && (line.left < box.left - 0.5 || line.right > box.right + 0.5)) over.push(`${label.textContent}: "${node.nodeValue}" ${line.left}-${line.right} in ${box.left}-${box.right}`);
    }
    return over;
  }));
  assert.deepEqual(cut, [], `${when}: a name is cut in the middle of a letter`);
}
/** Takes `key` by its middle and moves the pointer by `dx, dy`; the caller lets go. */
async function carry(page, key, dx, dy) {
  const from = await icon(page, key).boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + 24);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + dx, from.y + 24 + dy, { steps: 6 });
  return from;
}

async function onePressChoosesAndTwoOpen({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  await ground(page, url);
  apart(await boxes(page), 'at rest');
  await namesAreWhole(page, 'at rest');
  await icon(page, CSV).click();
  assert.deepEqual(await chosen(page), [CSV]);
  assert.equal(await opened(page), '', 'one press opened it');
  await icon(page, 'file:Plans').click({ modifiers: ['Shift'] });
  assert.deepEqual(await chosen(page), ['file:Plans', CSV].sort(), 'Shift does not add to what is chosen');
  await icon(page, CSV).dblclick();
  assert.equal(await opened(page), 'budget.csv');
  const { room } = await boxes(page);
  await page.mouse.click(room.right - 60, room.y + 200);
  assert.deepEqual(await chosen(page), [], 'a press on the bare ground leaves icons chosen');
}
onePressChoosesAndTwoOpen.colourBlind = true;

async function aHeldIconLandsWhereItIsShown({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  await ground(page, url);
  await icon(page, 'file:Plans').click();
  await icon(page, CSV).click({ modifiers: ['Shift'] });
  const plans = await icon(page, 'file:Plans').boundingBox();
  const from = await carry(page, CSV, 330, -90);
  const held = await icon(page, CSV).boundingBox();
  assert.ok(near(held, { x: from.x + 330, y: from.y - 90 }), `a held icon is at ${held.x},${held.y}, not under the pointer`);
  const lands = await page.getByTestId('desk-land').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y }; }));
  assert.equal(lands.length, 2, 'the two that are held do not each show where they land');
  await page.mouse.up();
  await settled(page);
  assert.equal(await page.getByTestId('desk-land').count(), 0);
  const now = [await icon(page, 'file:Plans').boundingBox(), await icon(page, CSV).boundingBox()];
  assert.ok(now.every((at) => lands.some((land) => near(at, land))), `they were let go over ${JSON.stringify(lands)} and stand at ${JSON.stringify(now)}`);
  assert.ok(near({ x: now[0].x - now[1].x, y: now[0].y - now[1].y }, { x: plans.x - from.x, y: plans.y - from.y }), 'they did not keep their places to one another');
  assert.equal(await opened(page), '', 'letting go opened it');
  apart(await boxes(page), 'after a move');
  await carry(page, CSV, 100, 60);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await settled(page);
  assert.ok(near(await icon(page, CSV).boundingBox(), now[1]), 'Escape did not give a held icon back');
}
aHeldIconLandsWhereItIsShown.colourBlind = true;

async function aBandAndTheKeysChooseAndMove({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  await ground(page, url);
  const { room, icons } = await boxes(page);
  const free = Math.max(...icons.map((i) => i.right)) + 60;
  await page.mouse.move(free, room.y + 6);
  await page.mouse.down();
  const to = { x: icons[0].x + 20, y: icons[1].y + 20 };
  await page.mouse.move(to.x, to.y, { steps: 6 });
  const band = await page.getByTestId('desk-band').boundingBox();
  assert.ok(near(band, { x: to.x, y: room.y + 6 }) && Math.abs(band.x + band.width - free) <= 1, `the band is ${JSON.stringify(band)}`);
  const touched = icons.filter((i) => i.x < free && i.right > to.x && i.y < to.y && i.bottom > room.y + 6).map((i) => i.key).sort();
  assert.deepEqual(await chosen(page), touched, 'the band does not choose what it touches');
  await page.mouse.up();
  assert.deepEqual(await chosen(page), touched, 'letting the band go changed what is chosen');

  await icon(page, icons[0].key).click();
  await page.keyboard.press('ArrowDown');
  assert.deepEqual(await chosen(page), [icons[1].key]);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.key), icons[1].key, 'the keyboard did not go with it');
  await page.keyboard.press('Shift+ArrowDown');
  assert.equal((await chosen(page)).length, 2);
  await page.keyboard.press('ControlOrMeta+a');
  assert.equal((await chosen(page)).length, icons.length);
  await icon(page, CSV).click();
  const before = await icon(page, CSV).boundingBox();
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('Alt+ArrowRight');
  await settled(page);
  const after = await icon(page, CSV).boundingBox();
  assert.ok(after.x > before.x + 90 && Math.abs(after.y - before.y) <= 1, `Alt and an arrow moved it from ${before.x},${before.y} to ${after.x},${after.y}`);
  apart(await boxes(page), 'after the keys');
  await page.keyboard.press('Enter');
  assert.equal(await opened(page), 'budget.csv', 'Enter does not open it');
}
aBandAndTheKeysChooseAndMove.colourBlind = true;

async function aSmallerDesktopKeepsEveryIcon({ page, url, viewport, look }) {
  if (phoneOf(viewport)) return;
  await ground(page, url);
  await carry(page, CSV, 700, 0);
  await page.mouse.up();
  await settled(page);
  const far = await icon(page, CSV).boundingBox();
  await page.setViewportSize({ width: 800, height: 520 });
  await settled(page);
  await laidOut(page);
  apart(await boxes(page), 'made smaller');
  await page.setViewportSize(viewport);
  await page.waitForFunction(([key, x, y]) => { const r = document.querySelector(`[data-key="${key}"]`).getBoundingClientRect(); return Math.abs(r.x - x) <= 1 && Math.abs(r.y - y) <= 1; }, [CSV, far.x, far.y], { timeout: 5_000 }).catch(() => assert.fail('made larger again, the icon is not where it was put'));
  // Another look has another ground: the same places, counted from its own corner.
  const [kept] = JSON.parse(await page.getByTestId('desk-state').textContent()).icons.filter((i) => i.key === CSV);
  const { room } = await boxes(page);
  await page.mouse.click(room.right - 160, room.y + 250, { button: 'right' });
  await page.getByTestId('desk-ground-style').click();
  const other = look === 'ledge' ? 'classic' : 'ledge';
  await page.getByTestId(`desk-style-${other}`).click();
  await page.keyboard.press('Escape');
  await page.locator(`[data-testid="desk"][data-look="${other}"]`).waitFor();
  await settled(page);
  await laidOut(page);
  apart(await boxes(page), `drawn as ${other}`);
  assert.deepEqual(JSON.parse(await page.getByTestId('desk-state').textContent()).icons.find((i) => i.key === CSV), kept, 'another look moved it');
}
aSmallerDesktopKeepsEveryIcon.colourBlind = true;

async function aTapOpensAndAPhoneHasFourAcross({ page, url, viewport }) {
  if (!phoneOf(viewport)) return;
  const context = await newParityContext(page.context().browser(), { viewport, hasTouch: true, reducedMotion: 'reduce' });
  try {
    const phone = await context.newPage();
    await ground(phone, url);
    const m = await boxes(phone);
    apart(m, 'on a phone');
    await namesAreWhole(phone, 'on a phone');
    assert.equal(new Set(m.icons.map((i) => Math.round(i.x))).size, 4, 'a phone does not have four icons across');
    const at = await icon(phone, CSV).boundingBox();
    await phone.touchscreen.tap(at.x + at.width / 2, at.y + 24);
    await phone.waitForFunction(() => document.querySelector('[data-testid="desk-opened"]').textContent === 'budget.csv');
    const apps = phone.getByTestId('desk-switcher').getByRole('button', { name: 'All apps' });
    const size = await apps.boundingBox();
    assert.ok(size.height >= 44 && size.width >= 44, `the way to every app is ${size.width}x${size.height}`);
    await apps.tap();
    await phone.getByTestId('desk-launcher').waitFor();
    const back = phone.getByTestId('desk-phone-bar').getByRole('button', { name: 'Show the desktop' });
    assert.ok((await back.boundingBox()).height >= 44);
    await back.tap();
    await phone.getByTestId('desk-launcher').waitFor({ state: 'hidden' });
  } finally { await context.close(); }
}
aTapOpensAndAPhoneHasFourAcross.colourBlind = true;

export const DESKTOP_GROUND_CHECKS = { onePressChoosesAndTwoOpen, aHeldIconLandsWhereItIsShown, aBandAndTheKeysChooseAndMove, aSmallerDesktopKeepsEveryIcon, aTapOpensAndAPhoneHasFourAcross };

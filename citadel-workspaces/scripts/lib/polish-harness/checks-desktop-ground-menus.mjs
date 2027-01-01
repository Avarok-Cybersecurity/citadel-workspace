import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { settled } from './checks-controls.mjs';
import { chosen, ground } from './checks-desktop-ground.mjs';
import { newParityContext } from '../ci-parity.mjs';
import { paintedContrast } from './painted-contrast.mjs';
import { layerTakesKeys } from '../layer-takes-keys.mjs';

/**
 * The menus of a desktop and what is behind it, in a real browser: the same rows from a right
 * click, the menu key and a long press; a file made from the ground's menu where it was pressed,
 * named, then opened by its app; what cannot be done absent or saying why; a window's menu alike
 * from its icon and its title bar; and every background telling itself apart, fetched from nowhere,
 * with every name on it read at 4.5:1 as painted.
 */
const phoneOf = (viewport) => viewport.width < 768;
const CSV = '[data-key="file:budget.csv"]';
const BACKGROUNDS = ['bands', 'slate', 'contours', 'grid', 'dawn', 'paper'];
const rowsOf = (menu) => menu.locator('[data-menu-label]').allInnerTexts();
/** Bare ground: right of every icon, in every look and size this runs in. */
const bare = async (page) => { const b = await page.locator('.desk-room').boundingBox(); return { x: b.x + b.width - 420, y: b.y + 150 }; };
/** The pieces of the names that are drawn: a name of three lines or more is cut after two. App marks are not names. */
const drawnNames = (page) => page.locator('.desk-room .desk-icon-label').evaluateAll((labels) => labels.flatMap((label) => {
  const foot = label.getBoundingClientRect().bottom;
  const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
  const drawn = [];
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) { const r = document.createRange(); r.selectNodeContents(node); if (r.getBoundingClientRect().bottom <= foot + 1) drawn.push(node.nodeValue.trim().slice(0, 40)); }
  return drawn;
}));
const inView = async (page, menu, what) => {
  const [m, v] = [await menu.boundingBox(), page.viewportSize()];
  assert.ok(m.x >= 0 && m.y >= 0 && m.x + m.width <= v.width + 0.5 && m.y + m.height <= v.height + 0.5, `${what} is ${JSON.stringify(m)} in ${v.width}x${v.height}`);
};

async function everyWayToAMenuGivesTheSameRows({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  await ground(page, url, 'desk-ground-window');
  await page.locator(CSV).click({ button: 'right' });
  const menu = page.getByTestId('desk-icon-menu');
  await menu.waitFor();
  await inView(page, menu, 'the menu');
  const byPointer = await rowsOf(menu);
  assert.deepEqual(byPointer, ['Open', 'Rename', 'Duplicate', 'Delete…']);
  assert.deepEqual(await chosen(page), ['file:budget.csv'], 'the menu is of an icon that is not chosen');
  const { violations } = await new AxeBuilder({ page }).include('[data-testid="desk-icon-menu"]').withTags(['wcag2a', 'wcag2aa', 'wcag22aa']).analyze();
  assert.deepEqual(violations.map((v) => `${v.id}: ${v.nodes[0]?.target}`), []);
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement.dataset.key), 'file:budget.csv', 'closing the menu lost the keyboard');
  await page.keyboard.press('Shift+F10');
  await menu.waitFor();
  assert.deepEqual(await rowsOf(menu), byPointer, 'the menu key gives another menu');
  await layerTakesKeys(page);
  await page.keyboard.press('Escape');
  await menu.waitFor({ state: 'detached' });

  const window_ = page.getByTestId('desk-window-1');
  await window_.locator('[data-desk-menu]').click();
  await settled(page);
  await layerTakesKeys(page);
  const byIcon = await rowsOf(page.locator('.desk-window-menu'));
  assert.ok(byIcon.length >= 5, `a window's menu has only ${byIcon}`);
  await page.keyboard.press('Escape');
  await page.locator('.desk-window-menu').waitFor({ state: 'detached' });
  const bar = await window_.locator('.desk-titlebar').boundingBox();
  await page.mouse.click(bar.x + bar.width / 2, bar.y + bar.height / 2, { button: 'right' });
  await page.locator('.desk-window-menu').waitFor();
  assert.deepEqual(await rowsOf(page.locator('.desk-window-menu')), byIcon, 'a right click on the title bar gives another menu');
}
everyWayToAMenuGivesTheSameRows.colourBlind = true;

async function aFileIsMadeWhereItWasAskedFor({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  await ground(page, url, 'desk-ground-creates');
  const at = await bare(page);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.getByTestId('desk-ground-create').hover();
  const products = page.getByTestId('desk-ground-create-menu');
  await products.waitFor();
  await settled(page);
  await inView(page, products, 'the menu of what can be made');
  const [outer, inner] = [await page.getByTestId('desk-ground-menu').boundingBox(), await products.boundingBox()];
  assert.ok(inner.x >= outer.x + outer.width - 12 || inner.x + inner.width <= outer.x + 12, 'it is drawn over the menu it opens from');
  assert.deepEqual(await rowsOf(products), ['Note', 'Board']);
  await products.getByText('Note').click();
  const field = page.getByTestId('desk-naming');
  await field.waitFor();
  await page.waitForFunction(() => document.activeElement?.dataset.testid === 'desk-naming');
  assert.deepEqual(await field.evaluate((el) => [el.value, el.selectionStart, el.selectionEnd]), ['Untitled note.note', 0, 13], 'the name is not ready to be typed over');
  assert.ok(await field.evaluate((el) => el.scrollWidth <= el.clientWidth), 'the name does not fit its field');
  const icon = await page.locator('[data-key="file:Untitled note.note"]').boundingBox();
  assert.ok(at.x >= icon.x - 8 && at.x <= icon.x + icon.width + 8 && at.y >= icon.y - 8 && at.y <= icon.y + icon.height + 8, `asked for at ${at.x},${at.y}, it is at ${icon.x},${icon.y}`);
  assert.equal(await page.getByTestId('desk-opened').textContent(), '', 'it opened before it had its name');
  await page.keyboard.type('Ideas');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('[data-testid="desk-opened"]').textContent === 'Ideas.note in com.acme.pad');
  await settled(page);
  const named = await page.locator('[data-key="file:Ideas.note"]').boundingBox();
  assert.ok(Math.abs(named.x - icon.x) <= 1 && Math.abs(named.y - icon.y) <= 1, 'it went elsewhere with its new name');
}
aFileIsMadeWhereItWasAskedFor.colourBlind = true;

async function aLongNameIsWrittenInFull({ page, url, viewport }) {
  await ground(page, url);
  await page.locator('[data-key="file:analytical-engine-notes-final-v3.pdf"]').dispatchEvent('contextmenu', { clientX: 200, clientY: 200 });
  await page.getByTestId('desk-icon-rename').click();
  const field = page.getByTestId('desk-naming');
  await page.waitForFunction(() => document.activeElement?.dataset.testid === 'desk-naming');
  await settled(page);
  const m = await field.evaluate((el) => { const r = el.getBoundingClientRect(), room = document.querySelector('.desk-room').getBoundingClientRect(); return { cut: el.scrollWidth - el.clientWidth, left: r.left - room.left, right: room.right - r.right, start: el.scrollLeft, label: getComputedStyle(document.querySelector('[data-naming="true"] .desk-icon-label')).visibility }; });
  assert.ok(m.left >= 0 && m.right >= 0, `the field leaves the desktop: ${JSON.stringify(m)}`);
  assert.ok(m.cut <= 0 || (phoneOf(viewport) && m.start === 0), `the name is cut by ${m.cut}px`);
  assert.equal(m.label, 'hidden', 'the old name is drawn under the field');
}
aLongNameIsWrittenInFull.colourBlind = true;

async function whatCannotBeDoneIsAbsentOrSaysWhy({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  await ground(page, url);
  const at = await bare(page);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.getByTestId('desk-ground-menu').waitFor();
  assert.equal(await page.getByTestId('desk-ground-create').count(), 0, 'Create File is there with nothing to create');
  await ground(page, url, 'desk-ground-refused');
  await page.mouse.click(at.x, at.y, { button: 'right' });
  for (const id of ['create', 'new-folder']) {
    const row = page.getByTestId(`desk-ground-${id}`);
    assert.equal(await row.getAttribute('aria-disabled'), 'true');
    assert.ok((await row.innerText()).includes('Server storage is turned off'), `"${id}" does not say why it cannot be done`);
  }
}
whatCannotBeDoneIsAbsentOrSaysWhy.colourBlind = true;

async function aLongPressOpensASheet({ page, url, viewport }) {
  if (!phoneOf(viewport)) return;
  const context = await newParityContext(page.context().browser(), { viewport, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  try {
    const phone = await context.newPage();
    await ground(phone, url, 'desk-ground-creates');
    const press = (selector) => phone.locator(selector).evaluate((el) => { const r = el.getBoundingClientRect(); el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, isPrimary: true, pointerType: 'touch', isPrimary: true, pointerId: 9, button: 0, clientX: r.left + 20, clientY: r.top + r.height - 90 })); });
    await press(CSV);
    const menu = phone.getByTestId('desk-icon-menu');
    await menu.waitFor();
    await settled(phone);
    await inView(phone, menu, 'the sheet');
    const m = await menu.boundingBox();
    assert.ok(m.width >= viewport.width - 24 && m.y + m.height >= viewport.height - 16, `the sheet is ${JSON.stringify(m)}: not across the foot`);
    assert.ok((await menu.evaluate((el) => getComputedStyle(el).boxShadow)).includes('0.36'), 'the desktop behind the sheet is not dimmed');
    const heights = await menu.getByRole('menuitem').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    assert.ok(heights.length >= 4 && heights.every((h) => h >= 44), `rows ${heights}`);
    const keys = await menu.locator('.desk-menu-key').evaluateAll((els) => ({ touch: matchMedia('(hover: none) and (pointer: coarse)').matches, all: els.length, drawn: els.filter((el) => el.getClientRects().length > 0).length }));
    assert.ok(keys.touch && keys.all > 0, `this is no touch screen, or no row has a key: ${JSON.stringify(keys)}`);
    assert.equal(keys.drawn, 0, 'the sheet shows keys a finger does not have');
    assert.equal(await menu.locator('.desk-sheet-title').innerText(), 'budget.csv');
    await phone.keyboard.press('Escape');
    await menu.waitFor({ state: 'detached' });
    await press('.desk-room');
    const own = phone.getByTestId('desk-ground-menu');
    await own.waitFor();
    assert.ok((await rowsOf(own)).includes('Note'), 'what can be made is not in the sheet itself');
  } finally { await context.close(); }
}
aLongPressOpensASheet.colourBlind = true;

async function everyBackgroundIsDrawnAndEveryNameReads({ page, url, viewport }) {
  const fetched = [];
  const seen = new Set();
  await ground(page, url);
  if (!phoneOf(viewport)) {
    const at = await bare(page);
    await page.mouse.click(at.x, at.y, { button: 'right' });
    await page.getByTestId('desk-ground-background').click();
    const picker = page.getByTestId('desk-background-picker');
    await picker.waitFor();
    await settled(page);
    await inView(page, picker, 'the picker');
    page.on('request', (r) => { if (!r.url().startsWith('data:') && !r.url().startsWith('blob:')) fetched.push(r.url()); });
    for (const id of BACKGROUNDS) {
      const swatch = picker.getByTestId(`desk-background-${id}`);
      assert.ok((await swatch.boundingBox()).height >= 44);
      await swatch.click();
      await page.locator(`[data-testid="desk-paper"][data-background="${id}"]`).waitFor();
      assert.equal(await swatch.getAttribute('aria-checked'), 'true');
    }
    assert.deepEqual(fetched, [], 'choosing a background fetched something');
  }
  for (const id of BACKGROUNDS) {
    await ground(page, url, 'desk-ground', `&background=${id}`);
    seen.add(await page.getByTestId('desk-paper').evaluate((el) => { const s = getComputedStyle(el); return s.backgroundImage + s.backgroundColor + s.backgroundSize; }));
    assert.ok((await page.locator('.desk-room .desk-icon-label').evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor))).every((c) => c.startsWith('rgb(')), `${id}: a name's plate is see-through`);
    const names = await drawnNames(page);
    const texts = (await paintedContrast(page, '.desk-room')).texts.filter((t) => names.includes(t.text));
    assert.ok(texts.length >= 12, `${id}: only ${texts.length} names were measured`);
    for (const t of texts) assert.ok(t.ratio >= 4.5, `${id}: "${t.text}" is ${t.ratio.toFixed(2)}:1`);
  }
  assert.equal(seen.size, BACKGROUNDS.length, 'two backgrounds are drawn alike');
}

async function aPictureOfOnesOwnIsKeptAndCalmed({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  await ground(page, url);
  const at = await bare(page);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.getByTestId('desk-ground-background').click();
  const png = Buffer.from(await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 64; c.height = 40; const x = c.getContext('2d'); x.fillStyle = '#c43'; x.fillRect(0, 0, 64, 40); return c.toDataURL('image/png').split(',')[1]; }), 'base64');
  const file = page.getByTestId('desk-background-file');
  await file.setInputFiles({ name: 'not a picture.png', mimeType: 'image/png', buffer: Buffer.from('<svg onload="x()"/>') });
  await page.getByTestId('desk-background-refused').waitFor();
  assert.equal(await page.getByTestId('desk-paper').count(), 0, 'something that is no picture is behind the desktop');
  await file.setInputFiles({ name: 'site.png', mimeType: 'image/png', buffer: png });
  const paper = page.locator('[data-testid="desk-paper"][data-background="picture"]');
  await paper.waitFor();
  assert.ok((await paper.evaluate((el) => getComputedStyle(el).backgroundImage)).startsWith('url("blob:'), 'the picture is not drawn');
  assert.equal(await page.getByTestId('desk-background-refused').count(), 0);
  await page.getByTestId('desk-background-calm').check();
  assert.equal(await paper.getAttribute('data-calm'), 'true');
}
aPictureOfOnesOwnIsKeptAndCalmed.colourBlind = true;

export const DESKTOP_GROUND_MENU_CHECKS = { everyWayToAMenuGivesTheSameRows, aFileIsMadeWhereItWasAskedFor, aLongNameIsWrittenInFull, whatCannotBeDoneIsAbsentOrSaysWhy, aLongPressOpensASheet, everyBackgroundIsDrawnAndEveryNameReads, aPictureOfOnesOwnIsKeptAndCalmed };

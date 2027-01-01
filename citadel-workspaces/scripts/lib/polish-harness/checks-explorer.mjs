import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';
import { newParityContext } from '../ci-parity.mjs';

/**
 * The file explorer in a desktop's window, in a real browser: that it is one bar and fits its
 * window at every width, that a mouse, a finger and the keys each work it, that a typed path leads
 * where it says or says why not, that dragging moves a file, and that a long folder is a short page.
 */
const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; };
const boxSrc = `const box = ${box.toString()};`;
const phoneOf = (viewport) => viewport.width < 768;
const A_PHONE = 'a phone has no mouse and no keys: aFingerOpensWithOneTap is its check';

async function openExplorer(page, address) {
  await page.goto(address);
  await page.getByTestId('desk-files').waitFor();
  await settled(page);
}
const entry = (page, name) => page.getByTestId('files-entry').filter({ hasText: name }).first();
const did = (page) => page.getByTestId('explorer-did').textContent();
const selected = async (page) => (await page.getByTestId('explorer-selected').textContent()).split('\n').filter(Boolean);
const title = (page) => page.getByTestId('files-title').innerText();
/** What has the keyboard, by its test id. */
const inHand = (page) => page.evaluate(() => document.activeElement?.getAttribute('data-testid'));
/** The field goes once what was typed has led somewhere. */
const arrivedAt = async (page, name) => { await page.getByTestId('files-path-field').waitFor({ state: 'detached' }); assert.equal(await title(page), name); };
const shownNames = (page) => page.getByTestId('files-entry').locator('.fx-text').allInnerTexts();

const measure = (page) => page.evaluate(`(() => { ${boxSrc}
  const files = document.querySelector('[data-testid="desk-files"]');
  const frame = files.closest('.desk-window') ?? files;
  const inside = box(frame);
  const on = (el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  const controls = [...frame.querySelectorAll('.fx button, .fx input, .fx-tools button, .fx-tools input, .fx [role="row"], .desk-ctl')].filter(on);
  const bar = [...frame.querySelectorAll('.fx-tools > *, .desk-ctl, .desk-name')].filter(on).map((el) => ({ el, what: el.getAttribute('aria-label') ?? el.className, b: box(el) })).filter((x) => x.b.w > 0);
  const list = document.querySelector('[data-testid="files-list"]');
  return {
    spill: controls.map((el) => ({ what: (el.getAttribute('aria-label') || el.innerText || el.tagName).slice(0, 40), b: box(el) })).filter(({ b }) => b.w > 0 && (b.x < inside.x - 1 || b.right > inside.right + 1)).map((s) => s.what),
    over: bar.flatMap((a, i) => bar.slice(i + 1).filter((o) => !a.el.contains(o.el) && !o.el.contains(a.el) && a.b.x < o.b.right - 0.5 && o.b.x < a.b.right - 0.5 && a.b.y < o.b.bottom - 0.5 && o.b.y < a.b.bottom - 0.5).map((o) => a.what + ' / ' + o.what)),
    title: box(document.querySelector('[data-testid="files-title"]')), tools: box(document.querySelector('.fx-tools')), titlebar: frame.querySelector('.desk-titlebar') && box(frame.querySelector('.desk-titlebar')),
    side: box(document.querySelector('[data-testid="files-places"]')), list: box(list), sideways: list.scrollWidth - list.clientWidth, foot: box(document.querySelector('[data-testid="files-path"]')), inside,
    rows: [...list.querySelectorAll('[data-testid="files-entry"]')].map((el) => box(el)), text: list.innerText,
    places: [...document.querySelectorAll('[data-testid="files-place"]')].map((el) => ({ name: el.textContent.trim(), title: el.title, current: el.getAttribute('aria-current') === 'page', h: box(el).h })),
  };
})()`);

async function theExplorerFitsItsWindow({ page, url, viewport }) {
  for (const [scenario, rowHeight] of [['desk-explorer', phoneOf(viewport) ? 56 : 32], ['desk-files', phoneOf(viewport) ? 56 : 32], ['desk-files-small', 56], ['desk-files-empty', 0]]) {
    await openExplorer(page, url(scenario));
    const m = await measure(page);
    assert.deepEqual(m.spill, [], `${scenario}: these overhang the window`);
    assert.deepEqual(m.over, [], `${scenario}: these lie over each other in the bar`);
    assert.ok(m.sideways <= 0, `${scenario}: the list scrolls ${m.sideways}px sideways`);
    assert.ok(m.title.w >= 40, `${scenario}: the folder's name has ${m.title.w}px`);
    if (m.titlebar !== null) {
      assert.ok(m.tools.y >= m.titlebar.y && m.tools.bottom <= m.titlebar.bottom + 0.5, `${scenario}: the tools are a bar of their own`);
      if (scenario !== 'desk-files-small') assert.ok(Math.abs(m.tools.x - m.list.x) <= 3 && Math.abs(m.side.right - m.list.x) <= 0.5, `${scenario}: the bar's tools start at ${m.tools.x} over a list that starts at ${m.list.x}`);
    }
    assert.ok(Math.abs(m.foot.bottom - m.inside.bottom) <= 2, `${scenario}: the path is not at the window's foot`);
    for (const row of m.rows) assert.equal(row.h, rowHeight, `${scenario}: a row is ${row.h}px high`);
    if (scenario === 'desk-files-empty') assert.match(m.text, /This folder is empty\./);
    else assert.ok(m.rows.length >= 6, `${scenario}: ${m.rows.length} rows are drawn`);
    assert.deepEqual(m.places.map((p) => p.name), ['Recents', 'Shared', 'My files', 'Documents', 'Received Files', 'Sent Files', 'Halden Works', 'Operations', 'Incident desk'], `${scenario}: the places`);
    assert.ok(m.places.every((p) => p.title === p.name), `${scenario}: a place cut short has no full name to read`);
  }
  await openExplorer(page, url('desk-network'));
  assert.deepEqual((await shownNames(page)), ['Ada Lovelace', 'Pedro Ramos', 'Tove Virtanen-Lindqvist af Hällström']);
}
theExplorerFitsItsWindow.colourBlind = true;

async function thePlacesAreADrawerInANarrowWindow({ page, url, viewport }) {
  await openExplorer(page, url(phoneOf(viewport) ? 'desk-explorer' : 'desk-files-small'));
  const places = page.getByTestId('files-places');
  const list = await page.getByTestId('files-list').boundingBox();
  assert.equal(await places.isVisible(), false, 'the drawer is out before it is asked for');
  await page.getByRole('button', { name: 'Places', exact: true }).click();
  await settled(page);
  const out = await places.boundingBox();
  assert.ok(out.width >= 200 && out.width < list.width, `the drawer is ${out.width}px of ${list.width}px`);
  assert.deepEqual(await page.getByTestId('files-list').boundingBox(), list, 'the drawer moved the list');
  await page.keyboard.press('Escape');
  await places.waitFor({ state: 'hidden' });
  assert.equal(await inHand(page), 'files-list', 'closing the drawer lost the keyboard');
  await page.getByRole('button', { name: 'Places', exact: true }).click();
  await page.getByTestId('files-place').filter({ hasText: 'Operations' }).click();
  await places.waitFor({ state: 'hidden' });
  assert.equal(await title(page), 'Operations');
  assert.deepEqual(await shownNames(page), ['Capacity room with a long name nobody shortened', 'Incident desk']);
}
thePlacesAreADrawerInANarrowWindow.colourBlind = true;

async function aMouseWorksTheExplorer({ page, url, viewport }) {
  if (phoneOf(viewport)) return A_PHONE;
  await openExplorer(page, url('desk-explorer'));
  await entry(page, 'budget.xlsx').click();
  assert.deepEqual(await selected(page), ['/budget.xlsx']);
  assert.match(await page.getByTestId('files-path').innerText(), /My files\s*budget\.xlsx/);
  await entry(page, 'README').click({ modifiers: ['ControlOrMeta'] });
  assert.deepEqual(await selected(page), ['/budget.xlsx', '/README']);
  await entry(page, 'shift-handover.txt').click();
  await entry(page, 'pump-house').click({ modifiers: ['Shift'] });
  assert.deepEqual(await selected(page), ['/shift-handover.txt', '/Incident 214', '/pump-house-photo.jpg']);
  await entry(page, 'budget.xlsx').dblclick();
  assert.equal(await did(page), 'open /budget.xlsx');
  // Sorting: by a head, and turned round by the same one.
  await page.getByRole('columnheader', { name: 'Name' }).getByRole('button').click();
  assert.deepEqual((await shownNames(page)).slice(0, 6), ['Documents', 'Empty', 'Incident 214', 'Received Files', 'Sent Files', '<b>not markup<b>.md']);
  assert.equal(await page.getByRole('columnheader', { name: 'Name' }).getAttribute('aria-sort'), 'ascending');
  assert.equal(await page.locator('.fx-group').count(), 0, 'a list by name has date headings');
  await page.getByRole('columnheader', { name: 'Size' }).getByRole('button').click();
  assert.equal((await shownNames(page))[5], 'launch-slides.pptx');
  await page.getByRole('button', { name: 'Group by date' }).click();
  assert.deepEqual(await page.locator('.fx-group').allInnerTexts().then((all) => all.map((t) => t.trim())), ['Today', 'Yesterday', 'Previous 7 days', 'Earlier']);
  // The grid holds the same entries, and none of its tiles overlap.
  await page.getByRole('button', { name: 'Grid' }).click();
  assert.equal((await shownNames(page)).length, 12);
  const tiles = await page.getByTestId('files-entry').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.right, r.bottom]; }));
  tiles.forEach((a, i) => tiles.slice(i + 1).forEach((b) => assert.ok(a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1], 'two tiles overlap')));
  // In, back and forward.
  await entry(page, 'Incident 214').dblclick();
  assert.deepEqual(await shownNames(page), ['timeline.xlsx', 'Photos']);
  await page.getByRole('button', { name: 'Back' }).click();
  assert.equal(await title(page), 'My files');
  await page.getByRole('button', { name: 'Forward' }).click();
  assert.equal(await title(page), 'Incident 214');
  await page.getByTestId('files-path').getByRole('button', { name: 'My files' }).click();
  await page.getByTestId('files-search').fill('nothing like it');
  assert.match(await page.getByTestId('files-list').innerText(), /Nothing here is called “nothing like it”\./);
  await page.getByTestId('files-search').fill('HAND');
  assert.deepEqual(await shownNames(page), ['shift-handover.txt']);
  // The menu is the file manager's own, on the entry that was pressed.
  await entry(page, 'shift-handover').click({ button: 'right' });
  assert.match(await page.getByRole('menu').innerText(), /Rename[\s\S]*Move to…[\s\S]*Delete/);
}
aMouseWorksTheExplorer.colourBlind = true;

async function theKeysWorkTheExplorer({ page, url, viewport }) {
  if (phoneOf(viewport)) return A_PHONE;
  await openExplorer(page, url('desk-explorer'));
  // The window that is opened has the keyboard, on its list.
  await page.keyboard.press('ArrowDown');
  assert.deepEqual(await selected(page), ['/shift-handover.txt']);
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowUp');
  assert.deepEqual(await selected(page), ['/shift-handover.txt', '/Incident 214']);
  assert.ok(await page.getByTestId('files-list').evaluate((el) => { const on = document.getElementById(el.getAttribute('aria-activedescendant')); return on?.dataset.key === '/Incident 214'; }), 'the list does not say which entry the keys are on');
  await page.keyboard.press('Enter');
  assert.equal(await title(page), 'Incident 214');
  await page.keyboard.press('Alt+ArrowLeft');
  assert.equal(await title(page), 'My files');
  await page.keyboard.type('bud');
  assert.deepEqual(await selected(page), ['/budget.xlsx']);
  await page.keyboard.press('F2');
  await page.keyboard.type('plan');
  await page.keyboard.press('Enter');
  await entry(page, 'plan.xlsx').waitFor();
  assert.equal(await inHand(page), 'files-list', 'renaming lost the keyboard');
  assert.deepEqual(await selected(page), ['/plan.xlsx'], 'the renamed file is no longer the selected one');
  await page.keyboard.press('ControlOrMeta+a');
  assert.equal((await selected(page)).length, 12);
  await page.keyboard.press('Escape');
  assert.deepEqual(await selected(page), []);
  await page.keyboard.press('ControlOrMeta+f');
  await page.keyboard.type('plan');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Delete');
  assert.match(await did(page), /remove \/plan\.xlsx$/);
}
theKeysWorkTheExplorer.colourBlind = true;

async function aTypedPathLeadsThereOrSaysWhyNot({ page, url, viewport }) {
  await openExplorer(page, url('desk-explorer'));
  const field = page.getByRole('combobox', { name: 'Path' });
  const ask = async () => { await page.getByRole('button', { name: 'Type a path' }).click({ position: { x: 20, y: 12 } }); await field.waitFor(); };
  const say = page.locator('.fx-say');
  // The icons of the desktop behind are options too.
  const offers = page.getByRole('listbox', { name: 'Folders' }).getByRole('option');
  const list = await page.getByTestId('files-list').boundingBox();
  await ask();
  await settled(page);
  assert.equal(await field.inputValue(), '/My files/');
  assert.deepEqual(await page.getByTestId('files-list').boundingBox(), list, 'opening the field moved the list');
  await field.fill('/halden works/op');
  assert.deepEqual(await offers.allInnerTexts().then((all) => all.map((t) => t.split('\n')[0])), ['Operations']);
  await field.press('Tab');
  assert.equal(await field.inputValue(), '/Halden Works/Operations/');
  // Who has the keyboard is noted by the page as the field goes: a key pressed right after Enter must find the list.
  await page.evaluate(() => {
    window.__inHandAsItWent = new Promise((tell) => {
      const went = new MutationObserver(() => {
        if (document.querySelector('[data-testid="files-path-field"]') !== null) return;
        went.disconnect();
        tell(document.activeElement?.getAttribute('data-testid') ?? null);
      });
      went.observe(document.body, { childList: true, subtree: true });
    });
  });
  await field.press('Enter');
  await arrivedAt(page, 'Operations');
  assert.equal(await page.evaluate(() => window.__inHandAsItWent), 'files-list', 'going somewhere lost the keyboard');
  assert.equal(await inHand(page), 'files-list', 'the list did not keep the keyboard');
  await ask();
  await field.fill('/My files/Incident 214/nope');
  await field.press('Enter');
  assert.equal(await say.innerText(), 'There is no folder called “nope” in Incident 214.');
  const [said, frame] = [await say.boundingBox(), await page.getByTestId('desk-files').boundingBox()];
  assert.ok(said.x >= frame.x && said.x + said.width <= frame.x + frame.width && said.y >= frame.y, `what is wrong is said outside the window: ${JSON.stringify(said)}`);
  await field.press('Escape');
  assert.equal(await title(page), 'Operations', 'Escape went somewhere');
  // Somebody's files are read when the path leads into them, and said to be unreadable when they are.
  await ask();
  await field.fill('/Shared/Ada Lovelace/Br');
  await offers.filter({ hasText: 'Bridge revisions' }).waitFor();
  await field.fill('/Shared/Pedro Ramos/');
  await field.press('Enter');
  await say.filter({ hasText: 'Those files could not be read: that person is not connected' }).waitFor();
  await field.fill('/Shared/Ada Lovelace/Bridge revisions');
  await field.press('Enter');
  await page.getByTestId('files-entry').filter({ hasText: 'span-detail' }).waitFor();
  if (phoneOf(viewport)) return undefined;
  await page.keyboard.press('/');
  await field.waitFor();
  await field.press('Escape');
  assert.equal(await inHand(page), 'files-list', 'the field took the keyboard with it');
}
aTypedPathLeadsThereOrSaysWhyNot.colourBlind = true;

async function draggingMovesAFileWhereItMayGo({ page, url, viewport }) {
  if (phoneOf(viewport)) return A_PHONE;
  await openExplorer(page, url('desk-explorer'));
  await entry(page, 'budget.xlsx').dragTo(entry(page, 'Incident 214'));
  assert.equal(await did(page), 'move /budget.xlsx to /Incident 214');
  // Sent Files lists what was sent: "Move to…" does not offer it, and neither does a drag.
  await entry(page, 'README').dragTo(entry(page, 'Sent Files'));
  assert.equal(await did(page), 'move /budget.xlsx to /Incident 214');
  await entry(page, 'Incident 214').dblclick();
  await entry(page, 'budget.xlsx').dragTo(page.getByTestId('files-path').getByRole('button', { name: 'My files' }));
  assert.match(await did(page), /move \/Incident 214\/budget\.xlsx to \/$/);
}
draggingMovesAFileWhereItMayGo.colourBlind = true;

async function aLongFolderIsAShortPage({ page, url }) {
  await openExplorer(page, url('desk-explorer-5000'));
  const list = page.getByTestId('files-list');
  const drawn = () => page.getByTestId('files-entry').count();
  assert.ok((await drawn()) <= 60, `${await drawn()} of 5012 rows are on the page`);
  for (const part of [0.31, 0.77, 1]) {
    await list.evaluate((el, to) => { el.scrollTop = (el.scrollHeight - el.clientHeight) * to; }, part);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const m = await list.evaluate((el) => { const v = el.getBoundingClientRect(); const lines = [...el.querySelectorAll('[data-testid="files-entry"], .fx-group')].map((r) => r.getBoundingClientRect()).filter((r) => r.bottom > v.top && r.top < v.bottom).sort((a, b) => a.top - b.top); return { n: lines.length, gap: Math.max(0, ...lines.slice(1).map((r, i) => r.top - lines[i].bottom)), from: lines[0].top - v.top, to: v.bottom - lines[lines.length - 1].bottom }; });
    assert.ok(m.n > 5 && m.gap <= 0.5 && m.from <= 30 && m.to <= 20, `scrolled to ${part}, the view has a hole: ${JSON.stringify(m)}`);
    assert.ok((await drawn()) <= 60, `${await drawn()} rows are on the page at ${part}`);
  }
  await list.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('End');
  const last = page.getByTestId('files-entry').filter({ hasText: 'README' });
  const [row, view] = [await last.boundingBox(), await list.boundingBox()];
  assert.ok(row.y >= view.y && row.y + row.height <= view.y + view.height + 0.5, 'End does not show the last entry');
}
aLongFolderIsAShortPage.colourBlind = true;

async function theBarBetweenTheToolsMovesTheWindow({ page, url, viewport }) {
  if (phoneOf(viewport)) return 'a phone\'s window does not move';
  await openExplorer(page, url('desk-explorer'));
  const at = async () => JSON.parse(await page.getByTestId('desk-state').textContent()).windows[0];
  const before = (await at()).rect;
  const drag = async (b) => { await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(b.x + b.width / 2 + 40, b.y + b.height / 2 + 30, { steps: 5 }); await page.mouse.up(); };
  await drag(await page.getByTestId('files-search').boundingBox());
  assert.deepEqual((await at()).rect, before, 'pressing in the search moved the window');
  await drag(await page.getByTestId('files-title').boundingBox());
  const after = (await at()).rect;
  assert.deepEqual([after.x - before.x, after.y - before.y], [40, 30], 'pressing the folder\'s name does not move the window');
  await page.getByTestId('files-title').dblclick();
  assert.equal((await at()).mode, 'maximised');
}
theBarBetweenTheToolsMovesTheWindow.colourBlind = true;

async function aFingerOpensWithOneTap({ page, url, viewport }) {
  if (!phoneOf(viewport)) return 'measured on the phone';
  const context = await newParityContext(page.context().browser(), { viewport, hasTouch: true, reducedMotion: 'reduce' });
  try {
    const touch = await context.newPage();
    await openExplorer(touch, url('desk-explorer'));
    if (await touch.evaluate(() => matchMedia('(pointer: coarse)').matches)) {
      const small = await touch.evaluate(() => [...document.querySelectorAll('.fx button, .fx-tools button, .fx-field')].filter((el) => el.checkVisibility({ visibilityProperty: true })).map((el) => ({ what: el.getAttribute('aria-label') ?? el.innerText, h: el.getBoundingClientRect().height })).filter((x) => x.h < 44));
      assert.deepEqual(small, [], 'these are too low for a finger');
    }
    await entry(touch, 'shift-handover.txt').tap();
    assert.equal(await did(touch), 'open /shift-handover.txt');
    await entry(touch, 'Incident 214').tap();
    await touch.getByTestId('files-entry').filter({ hasText: 'timeline.xlsx' }).waitFor();
  } finally { await context.close(); }
}
aFingerOpensWithOneTap.colourBlind = true;

/** Every line of text over what is painted behind it, chosen or not: a look and a theme each bring colours. */
async function theExplorerCanBeRead({ page, url, viewport }) {
  await openExplorer(page, url('desk-explorer'));
  if (!phoneOf(viewport)) await entry(page, 'Incident 214').click();
  await page.mouse.move(0, 0);
  await settled(page);
  const low = await page.evaluate(() => {
    const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const paint = (colours) => { pen.clearRect(0, 0, 1, 1); for (const c of colours) { pen.fillStyle = c; pen.fillRect(0, 0, 1, 1); } return pen.getImageData(0, 0, 1, 1).data; };
    const lum = (d) => { const [r, g, b] = [...d].slice(0, 3).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    return [...document.querySelectorAll('.fx .fx-text, .fx .fx-date, .fx .fx-size, .fx .fx-kind, .fx .fx-sub, .fx .fx-group span, .fx .fx-sec, .fx .fx-nav > span, .fx .fx-crumb > span, .fx .fx-picked > span, .fx .fx-head button > span')].filter((el) => el.checkVisibility({ visibilityProperty: true })).map((el) => {
      const behind = [];
      for (let at = el; at !== null; at = at.parentElement) behind.unshift(getComputedStyle(at).backgroundColor);
      const [a, b] = [lum(paint(behind)), lum(paint([...behind, getComputedStyle(el).color]))];
      return { what: el.className || el.innerText, text: el.innerText, ratio: Number(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2)) };
    }).filter((x) => x.ratio < 4.5);
  });
  assert.deepEqual(low, [], 'these are under 4.5:1');
}

export const EXPLORER_CHECKS = { theExplorerFitsItsWindow, thePlacesAreADrawerInANarrowWindow, aMouseWorksTheExplorer, theKeysWorkTheExplorer, aTypedPathLeadsThereOrSaysWhyNot, draggingMovesAFileWhereItMayGo, aLongFolderIsAShortPage, theBarBetweenTheToolsMovesTheWindow, aFingerOpensWithOneTap, theExplorerCanBeRead };

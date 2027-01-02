import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

/**
 * Several desktops and the organisation, in a real browser over the real Desktop and store: a held
 * window at an edge, the desktop it makes and the way back, what a reload finds, a record from
 * before there were several; and the graph, whose parts never lie on each other, whose card hides no
 * name, and which takes a window to a place.
 */
const phoneOf = (viewport) => viewport.width < 768;
const near = (a, b, by = 2) => Math.abs(a - b) <= by;
const marks = (page) => page.getByTestId('desk-mark-at');
const boxOf = (page, selector) => page.locator(selector).first().evaluate((el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
const APP = '.desk-slide[data-near="true"] .desk-window';
const open = async (page, url, scenario = 'desks', look = 'classic') => { await page.goto(`${url(scenario)}&look=${look}`); await page.locator('[data-testid="desk-ground"], [data-testid="desk-phone"]').first().waitFor(); await settled(page); };
const current = (page) => page.locator('[data-desk-mark][aria-current="true"]').getAttribute('data-desk-mark');

async function lift(page) {
  const bar = await boxOf(page, `${APP} .desk-titlebar`);
  await page.mouse.move(bar.x + bar.w / 2, bar.y + 18);
  await page.mouse.down();
  await page.mouse.move(bar.x + bar.w / 2 + 20, bar.y + 60, { steps: 4 });
}

async function anEdgeHeldOnMakesADesktop({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  await open(page, url);
  assert.equal(await marks(page).count(), 1);
  const key = await page.locator(`${APP} [data-testid="harness-app"]`).getAttribute('data-key');
  await page.locator(`${APP} [data-testid="harness-app"]`).evaluate((el) => { el.dataset.same = 'yes'; });
  // Half at once; away again before the ledge is full: nothing.
  await lift(page);
  await page.mouse.move(viewport.width - 6, 300, { steps: 6 });
  await page.locator('.desk-snap-hint').waitFor();
  await page.getByTestId('desk-ledge').waitFor();
  const ledge = await boxOf(page, '[data-testid="desk-ledge"]');
  assert.ok(near(ledge.x + ledge.w, viewport.width) && near(ledge.w, 248) && near(ledge.h, 88), `the ledge is ${JSON.stringify(ledge)}`);
  assert.match(await page.getByTestId('desk-ledge').innerText(), /New desktop/);
  await page.mouse.move(viewport.width - 200, 300, { steps: 4 });
  await page.waitForTimeout(1100);
  assert.equal(await page.getByTestId('desk-ledge').count(), 0);
  assert.equal(await marks(page).count(), 1, 'a hold given up made a desktop');
  // Held on: a new one, with the window in the hand, under the pointer.
  await page.mouse.move(viewport.width - 6, 300, { steps: 6 });
  await page.waitForFunction(() => document.querySelectorAll('[data-desk-mark]').length === 2);
  await page.mouse.move(700, 260, { steps: 6 });
  // Written on the next frame, which a busy machine may be late with; the window has to come to the pointer by itself.
  await page.waitForFunction(() => { const r = document.querySelector('.desk-slide[data-held] .desk-window')?.getBoundingClientRect(); return r !== undefined && r.left < 700 && r.right > 700; });
  const held = await boxOf(page, '.desk-slide[data-held] .desk-window');
  assert.ok(held.x < 700 && held.x + held.w > 700, `the window is at ${held.x} and the pointer at 700`);
  await page.mouse.up();
  await settled(page);
  assert.equal(await current(page), 'private:1');
  const app = page.locator(`${APP} [data-testid="harness-app"]`);
  assert.deepEqual([await app.getAttribute('data-key'), await app.getAttribute('data-same')], [key, 'yes'], 'the app was started again');
  assert.match(await page.getByTestId('desk-notice').innerText(), /now on Desktop 1/);
  // Kept across a reload; then taken back by key.
  await page.waitForTimeout(600);
  await page.reload();
  await page.locator(APP).first().waitFor();
  assert.deepEqual([await marks(page).count(), await current(page)], [2, 'private:1']);
  await page.keyboard.press('Control+Alt+Shift+ArrowLeft');
  await page.waitForFunction(() => document.querySelector('[data-desk-mark][aria-current="true"]')?.getAttribute('data-desk-mark') === 'room');
  await page.locator(APP).first().waitFor();
}

async function anEmptyDesktopGoesWhenLeft({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  await open(page, url);
  await page.keyboard.press('Control+Alt+n');
  await page.waitForFunction(() => document.querySelectorAll('[data-desk-mark]').length === 2);
  await page.keyboard.press('Alt+1');
  await page.waitForFunction(() => document.querySelectorAll('[data-desk-mark]').length === 1);
  assert.equal(await page.locator(APP).count(), 1, 'the desktop kept before there were several has its window');
}

const partsOf = (page) => page.evaluate(() => [...document.querySelectorAll('.org-disc, .org-name > span, .org-fold')].filter((e) => getComputedStyle(e).visibility === 'visible').map((e) => { const r = e.getBoundingClientRect(); return { of: `${e.className} ${e.closest('.org-place').dataset.place}`, x: r.x, y: r.y, r: r.right, b: r.bottom }; }));
const onEachOther = (a, b) => a.x < b.r - 0.5 && b.x < a.r - 0.5 && a.y < b.b - 0.5 && b.y < a.b - 0.5;

async function theOrganisationHidesNothing({ page, url, viewport }) {
  const phone = phoneOf(viewport);
  for (const look of ['classic', 'ledge', 'altitude']) for (const scenario of ['desks', 'desks-large']) {
    await open(page, url, scenario, look);
    await page.getByTestId('desk-org-button').click();
    await page.getByTestId('org').waitFor();
    await settled(page);
    assert.equal(await page.getByTestId('org-place').count(), scenario === 'desks' ? 9 : 11, `${look} ${scenario}`);
    if (scenario === 'desks-large') { await page.locator('[data-place="o0"] .org-fold').click(); await page.locator('[data-org-disc="o0r0"]').waitFor(); }
    const parts = await partsOf(page);
    parts.forEach((a, i) => parts.slice(i + 1).forEach((b) => assert.ok(!onEachOther(a, b), `${look} ${scenario}: ${a.of} lies on ${b.of}`)));
    const drawn = await page.evaluate(() => [...document.querySelectorAll('.org-fold, .org-x')].map((e) => Math.min(e.offsetWidth, e.offsetHeight)));
    assert.ok(drawn.every((n) => n >= 44), `a control is ${Math.min(...drawn)}px`);
    // A window's corners in the small drawing lie inside the round disc, or its edge cuts the window off.
    const cut = await page.evaluate(() => [...document.querySelectorAll('.org-disc .org-shape')].map((e) => {
      const d = e.closest('.org-disc').getBoundingClientRect(), r = e.getBoundingClientRect(), x = d.x + d.width / 2, y = d.y + d.height / 2;
      return Math.max(...[[r.left, r.top], [r.right, r.top], [r.left, r.bottom], [r.right, r.bottom]].map(([a, b]) => Math.hypot(a - x, b - y))) - d.width / 2;
    }));
    assert.ok(cut.length > 0 || scenario !== 'desks', `${look}: no window is drawn in the graph`);
    assert.ok(cut.every((n) => n <= 0.5), `${look} ${scenario}: a window reaches ${Math.max(...cut).toFixed(1)}px past its disc`);
    if (phone || scenario !== 'desks') continue;
    for (const id of ['room', 'studio', 'hw']) {
      await page.locator(`[data-org-disc="${id}"]`).hover();
      await page.locator('.org-card[data-ready="true"]').getByRole('heading').waitFor();
      await settled(page);
      const card = await boxOf(page, '.org-card');
      const c = { x: card.x, y: card.y, r: card.x + card.w, b: card.y + card.h };
      (await partsOf(page)).filter((q) => !q.of.endsWith(` ${id}`)).forEach((q) => assert.ok(!onEachOther(c, q), `${look}: the card of ${id} lies on ${q.of}`));
      await page.keyboard.press('Escape');
      if (await page.getByTestId('org').count() === 0) await page.getByTestId('desk-org-button').click();
    }
  }
}

async function aWindowIsTakenToAPlace({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  await open(page, url);
  await lift(page);
  await page.mouse.move(640, 6, { steps: 6 });
  await page.getByTestId('org').waitFor();
  const at = async (id) => { const b = await boxOf(page, `[data-org-disc="${id}"]`); await page.mouse.move(b.x + b.w / 2, b.y + b.h / 2, { steps: 5 }); await settled(page); };
  await at('people');
  assert.match(await page.getByTestId('org-bring').innerText(), /Kanban may not run in People and pay/);
  await at('brand');
  assert.match(await page.getByTestId('org-bring').innerText(), /Let go to put Kanban in Brand/);
  assert.ok((await boxOf(page, '.desk-slide[data-held] .desk-window')).w < 200, 'the held window hides the places');
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector('[data-desk-mark][aria-current="true"]')?.getAttribute('data-desk-mark') === 'brand');
  await page.locator(APP).first().waitFor();
  // Closed from the graph: its trace stays, Undo brings it back.
  await page.keyboard.press('Control+Alt+ArrowUp');
  await page.locator('[data-place="brand"] .org-x').click();
  await page.locator('[data-place="brand"][data-state="saved"] [data-testid="org-drawing"]').waitFor();
  await page.getByTestId('desk-undo').click();
  await page.locator('[data-place="brand"][data-state="here"] .org-disc').waitFor();
  // Two presses go in; what was kept in a place before is there.
  await page.locator('[data-org-disc="studio"]').click();
  await page.getByTestId('org-enter').click();
  await page.waitForFunction(() => document.querySelector('[data-desk-mark][aria-current="true"]')?.getAttribute('data-desk-mark') === 'studio');
  assert.equal(await page.locator(APP).count(), 2);
}

async function aFingerGoesToTheNextDesktop({ page, url, viewport }) {
  if (!phoneOf(viewport)) return;
  await open(page, url);
  await page.getByTestId('desk-org-button').click();
  await page.locator('[data-org-disc="ops"]').click();
  await page.getByTestId('org-enter').click();
  await page.locator('[data-testid="desk-org-button"][aria-label$="desktop 2 of 2"]').waitFor();
  const bar = await boxOf(page, '[data-testid="desk-switcher"]');
  for (const [from, to, then] of [[120, 260, 'desktop 1 of 2'], [260, 120, 'desktop 2 of 2']]) {
    await page.mouse.move(from, bar.y + bar.h / 2);
    await page.mouse.down();
    await page.mouse.move(to, bar.y + bar.h / 2, { steps: 8 });
    await page.mouse.up();
    await page.locator(`[data-testid="desk-org-button"][aria-label$="${then}"]`).waitFor();
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'the page scrolls sideways');
}
const cardIn = (desk) => `.desk-slide[data-kind="ground"][data-desk="${desk}"] [data-testid="desk-card"]`;
const paneIn = (page, desk) => page.locator(`${cardIn(desk)} [data-testid="harness-app"]`).evaluate((el) => [el.dataset.key, el.dataset.file]);

async function filesAreTheirDesktops({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  await open(page, url, 'desks-files');
  assert.deepEqual(await paneIn(page, 'room'), ['room#card-2', '/Desktop/Operations - Incident desk/Handover.note']);
  const app = page.locator(`${APP} [data-testid="harness-app"]`);
  await app.evaluate((el) => { el.dataset.same = 'yes'; });
  // The window on the file goes along; the card it was opened beside stays, and the other desktop has its own.
  await page.keyboard.press('Control+Alt+Shift+ArrowRight');
  await page.waitForFunction(() => document.querySelector('[data-desk-mark][aria-current="true"]')?.getAttribute('data-desk-mark') === 'studio');
  await settled(page);
  assert.deepEqual(await app.evaluate((el) => [el.dataset.key, el.dataset.file, el.dataset.same]), ['room#1', '/Desktop/Operations - Incident desk/Handover.note', 'yes'], 'the app was started again, or without its file');
  assert.deepEqual(await paneIn(page, 'studio'), ['studio#card-1', '/Desktop/Design studio/Handover.note']);
  const [there, here] = [await boxOf(page, cardIn('studio')), await boxOf(page, cardIn('room'))];
  assert.ok(there.x >= 0 && there.x + there.w <= viewport.width && here.x + here.w <= 0, `the cards are at ${there.x} and ${here.x}`);
  assert.equal(await page.locator(cardIn('room')).evaluate((el) => el.closest('[inert]') !== null), true, 'a card out of sight takes the keyboard');
  // Closed with its card and window, and back with both.
  await page.keyboard.press('Control+Alt+ArrowUp');
  await page.locator('[data-place="studio"] .org-x').click();
  await page.locator(cardIn('studio')).waitFor({ state: 'detached' });
  assert.match(await page.getByTestId('desk-notice').innerText(), /Its window and widget are saved/);
  await page.getByTestId('desk-undo').click();
  await page.locator(cardIn('studio')).waitFor();
  assert.deepEqual(await paneIn(page, 'studio'), ['studio#card-1', '/Desktop/Design studio/Handover.note']);
  // The version in the corner opens About on the desktop the person is on.
  await page.getByTestId('org-version').click();
  await page.locator(`${APP} [data-testid="about-version"]`).waitFor();
  assert.equal(await page.getByTestId('org').count(), 0);
}
for (const check of [anEdgeHeldOnMakesADesktop, anEmptyDesktopGoesWhenLeft, theOrganisationHidesNothing, aWindowIsTakenToAPlace, aFingerGoesToTheNextDesktop, filesAreTheirDesktops]) check.colourBlind = true;

export const DESKS_CHECKS = { anEdgeHeldOnMakesADesktop, anEmptyDesktopGoesWhenLeft, theOrganisationHidesNothing, aWindowIsTakenToAPlace, aFingerGoesToTheNextDesktop, filesAreTheirDesktops };

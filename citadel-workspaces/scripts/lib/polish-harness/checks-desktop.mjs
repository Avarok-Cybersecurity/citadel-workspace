import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';
import { DESKTOP_BAR_CHECKS } from './checks-desktop-bar.mjs';
import { DESKTOP_SUSPENDED_CHECKS } from './checks-desktop-suspended.mjs';
import { DESKTOP_LOOK_CHECKS } from './checks-desktop-looks.mjs';
import { DESKTOP_EDGE_CHECKS } from './checks-desktop-edges.mjs';
import { DESKTOP_FRAME_CHECKS } from './checks-desktop-frame.mjs';
import { DESKTOP_GROUND_CHECKS } from './checks-desktop-ground.mjs';
import { DESKTOP_GROUND_MENU_CHECKS } from './checks-desktop-ground-menus.mjs';
import { DESKTOP_MENU_MOVES_CHECKS } from './checks-desktop-menu-moves.mjs';
import { DESKS_CHECKS } from './checks-desks.mjs';
import { WINDOW_PEOPLE_CHECKS } from './checks-window-people.mjs';
import { DESKTOP_RESIZE_CHECKS } from './checks-desktop-resize.mjs';
import { EXPLORER_CHECKS } from './checks-explorer.mjs';
import { PANE_FULLSCREEN_CHECKS } from './checks-pane-fullscreen.mjs';

/**
 * A space's desktop, in a real browser: "+" and the Desktop tab for a member who may change
 * nothing; the launcher's tiles and their names; a window that follows the pointer on a layer of
 * its own and is told to the window manager once, when let go; and the workspace's mark on Start. The file explorer is checks-explorer.mjs, resizing is checks-desktop-resize.mjs and -edges.mjs,
 * the frame and the strip -frame.mjs, the bar and its notch -bar.mjs, full screen checks-pane-fullscreen.mjs, the icons -ground.mjs, their menus and the backgrounds -ground-menus.mjs.
 */
const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom }; };
const boxSrc = `const box = ${box.toString()};`;
const phoneOf = (viewport) => viewport.width < 768;

async function plusOpensEachPersonsDesktop({ page, url, viewport }) {
  await page.goto(url('desk-tab'));
  const add = page.getByRole('button', { name: 'Open apps' });
  await add.waitFor();
  const size = await add.boundingBox();
  assert.ok(size.width >= 44 && size.height >= 44, `"+" is ${size.width}x${size.height}`);
  await add.click();
  await page.locator('[data-testid="desk"], [data-testid="desk-phone"]').waitFor();
  await settled(page);
  assert.equal(await page.getByRole('tab', { selected: true }).innerText().then((t) => t.trim()), 'Desktop');
  const m = await page.evaluate(`(() => { ${boxSrc}
    const pane = box(document.querySelector('[data-testid="node-tabs-pane"]'));
    const desk = box(document.querySelector('[data-testid="desk"], [data-testid="desk-phone"]'));
    const row = box(document.querySelector('[data-testid="node-tab-row"]'));
    return { pane, desk, row, scrolls: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  })()`);
  assert.ok(Math.abs(m.desk.w - m.pane.w) <= 1, `the desktop is ${m.desk.w}px wide in a ${m.pane.w}px pane`);
  assert.ok(Math.abs(m.desk.bottom - m.pane.bottom) <= 1 && Math.abs(m.desk.y - m.row.bottom) <= 1, `the desktop does not fill the pane under its tabs: ${JSON.stringify(m.desk)} in ${JSON.stringify(m.pane)}`);
  assert.equal(m.scrolls, 0, 'the page scrolls sideways');
  if (phoneOf(viewport)) {
    assert.ok(!(await page.getByTestId('node-tab-hide-desktop').isVisible()), 'a phone\'s row has a "×"');
    await page.getByRole('button', { name: 'Tab options' }).click();
    const close = page.getByRole('menuitem', { name: 'Close the Desktop tab' });
    await settled(page);
    assert.ok((await close.boundingBox()).height >= 44, 'the row that closes the tab is under 44px');
    await close.click();
  } else {
    await page.getByTestId('node-tab-hide-desktop').click();
  }
  await page.getByTestId('node-tabs-page').waitFor();
  assert.equal(await page.getByRole('tab', { name: 'Desktop' }).count(), 0, 'the Desktop tab is still in the row');
}
plusOpensEachPersonsDesktop.colourBlind = true;

async function theLauncherNamesWhatItOpens({ page, url, viewport }) {
  for (const [scenario, pins] of [['desk-launcher', true], ['desk-launcher-member', false]]) {
    await page.goto(url(scenario));
    await page.getByTestId('desk-launcher').waitFor();
    await settled(page);
    const m = await page.evaluate(`(() => { ${boxSrc}
      const launcher = document.querySelector('[data-testid="desk-launcher"]');
      const tiles = [...launcher.querySelectorAll('[data-testid="launcher-app"], [data-testid="launcher-recent"]')].map((tile) => {
        const label = tile.querySelector('.desk-icon-label');
        // A word drawn on two lines was broken inside: each run of letters is measured where it is drawn.
        const split = [];
        const walker = document.createTreeWalker(label, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
          for (const word of node.nodeValue.matchAll(/\S+/g)) {
            const range = document.createRange(); range.setStart(node, word.index); range.setEnd(node, word.index + word[0].length);
            if (new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top))).size > 1) split.push(word[0]);
          }
        }
        return { split, clipped: label.scrollWidth - label.clientWidth, name: tile.getAttribute('title'), aria: tile.getAttribute('aria-label'), shown: label.innerText, box: box(tile), label: box(label), lineHeight: parseFloat(getComputedStyle(label).lineHeight) };
      });
      const marks = [...launcher.querySelectorAll('[data-testid="launcher-app"]')].filter((app) => !app.querySelector('[data-testid="app-icon-image"]')).flatMap((app) => [...app.querySelectorAll('[data-testid="desk-mark"]')]).map((mark) => ({ pictured: launcher.querySelectorAll('[data-testid="launcher-app"] [data-testid="app-icon-image"]').length, text: mark.textContent, tint: mark.dataset.tint, bg: getComputedStyle(mark).backgroundImage + getComputedStyle(mark).backgroundColor }));
      const pins = [...launcher.querySelectorAll('[data-testid="launcher-add-tab"]')].map((pin) => ({ box: box(pin), name: pin.getAttribute('aria-label'), top: document.elementFromPoint(box(pin).x + box(pin).w / 2, box(pin).y + box(pin).h / 2) === pin || pin.contains(document.elementFromPoint(box(pin).x + box(pin).w / 2, box(pin).y + box(pin).h / 2)) }));
      const store = box(launcher.querySelector('[data-testid="launcher-store"]'));
      return { tiles, marks, pins, store, launcher: box(launcher) };
    })()`);
    assert.ok(m.tiles.length >= 8, `the launcher shows ${m.tiles.length} tiles`);
    for (const tile of m.tiles) {
      assert.ok(tile.box.w >= 44 && tile.box.h >= 44, `the "${tile.name}" tile is ${tile.box.w}x${tile.box.h}`);
      assert.ok(tile.aria.startsWith('Open ') && tile.aria.includes(tile.name.split(',')[0]), `the "${tile.name}" tile is announced as "${tile.aria}"`);
      assert.ok(tile.label.x >= tile.box.x - 0.5 && tile.label.right <= tile.box.right + 0.5, `the name of "${tile.name}" overhangs its tile`);
      assert.ok(tile.label.h <= 2 * tile.lineHeight + 1, `the name of "${tile.name}" is ${tile.label.h}px high, more than two lines of ${tile.lineHeight}px`);
      // A name is cut only with an ellipsis, never mid-word at a line's end: every word shown is a word of the name or ends in "…".
      assert.deepEqual(tile.split, [], `"${tile.name}" is broken inside a word`);
      assert.ok(tile.clipped <= 1, `the name of "${tile.name}" is cut off ${tile.clipped}px short, with no ellipsis`);
      const pieces = (text) => text.split(/\s+|(?<=[._\-/])/).filter(Boolean);
      const whole = pieces(tile.name.split(', ')[0]);
      for (const word of pieces(tile.shown)) {
        assert.ok(word.endsWith('…') || whole.includes(word), `"${tile.name}" is shown broken inside a word: "${tile.shown.replace(/\n/g, ' / ')}"`);
      }
    }
    const sync = m.tiles.find((t) => t.name === 'synchronized.work');
    assert.ok(sync !== undefined && /synchronized\.\s*work/.test(sync.shown), `"synchronized.work" is shown as "${sync?.shown}"`);
    // An app with a picture shows it, never letters; those with none are told apart: no two tiles carry the same letters on the same tint.
    assert.ok(m.marks.length >= 3 && m.marks[0].pictured >= 3 && m.marks.length + m.marks[0].pictured >= 6, `${m.marks.length} apps carry a mark and ${m.marks[0]?.pictured} their own picture`);
    assert.equal(new Set(m.marks.map((k) => `${k.text}|${k.tint}`)).size, m.marks.length, `two apps carry the same mark: ${m.marks.map((k) => `${k.text}/${k.tint}`).join(' ')}`);
    assert.ok(new Set(m.marks.map((k) => k.bg)).size >= 3, 'the marks are all drawn on one tint');
    if (pins) {
      assert.ok(m.pins.length >= 4, `only ${m.pins.length} apps can be made a tab`);
      for (const pin of m.pins) {
        assert.ok(pin.box.w >= 44 && pin.box.h >= 44, `"${pin.name}" is ${pin.box.w}x${pin.box.h}`);
        assert.ok(/^Add .+ as a tab for everyone$/.test(pin.name), `a pin is named "${pin.name}"`);
        assert.ok(pin.top, `"${pin.name}" is covered at its centre`);
      }
    } else {
      assert.equal(m.pins.length, 0, 'a person who may not add a tab is offered it');
    }
    assert.ok(m.store.h >= 44, `the App Store button is ${m.store.h}px high`);
    assert.ok(m.store.right <= m.launcher.right + 0.5 && m.store.x >= m.launcher.x, 'the App Store button overhangs the launcher');
  }
  void viewport;
}

async function aHeldWindowMovesOnItsOwnLayer({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  await page.goto(url('desk-four-windows'));
  const win = page.getByTestId('desk-window-4');
  await win.waitFor();
  await settled(page);
  const state = () => page.getByTestId('desk-state').textContent();
  const rectOf = async (id) => JSON.parse(await state()).windows.find((w) => w.id === id).rect;
  const before = await state();
  const start = await rectOf(4);
  const bar = await win.getByTestId('desk-titlebar').boundingBox();
  // Up and to the right, as far as there is room.
  const up = Math.min(100, start.y);
  const from = { x: bar.x + 140, y: bar.y + bar.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 20, from.y - up / 2, { steps: 4 });
  await page.mouse.move(from.x + 40, from.y - up, { steps: 4 });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  const held = await page.evaluate(`(() => { ${boxSrc}
    const el = document.querySelector('[data-testid="desk-window-4"]');
    return { box: box(el), transform: el.style.transform, hint: el.style.willChange, left: el.style.left, body: getComputedStyle(el.querySelector('[data-testid="desk-window-body"]')).contain };
  })()`);
  const ground = await page.getByTestId('desk-ground').boundingBox();
  assert.ok(Math.abs(held.box.x - (ground.x + start.x + 40)) <= 1 && Math.abs(held.box.y - (ground.y + start.y - up)) <= 1, `the held window is at ${held.box.x},${held.box.y}, not under the pointer`);
  assert.ok(new RegExp(`translate3d\\(40px, -?${up}px, 0(px)?\\)`).test(held.transform), `the held window is moved by "${held.transform}"`);
  assert.equal(held.left, `${start.x}px`, 'the held window was laid out again while it moved');
  assert.equal(held.hint, 'transform', 'the held window has no layer hint');
  assert.equal(await state(), before, 'the window manager was told while the window was still held');
  assert.ok(held.body === 'content' || held.body === 'strict' || (held.body.includes('paint') && held.body.includes('layout')), `a window's contents are contained as "${held.body}"`);
  await page.mouse.up();
  await page.waitForFunction((x) => document.querySelector('[data-testid="desk-window-4"]').style.left === `${x}px`, start.x + 40);
  const let_go = await page.evaluate(() => { const el = document.querySelector('[data-testid="desk-window-4"]'); return { transform: el.style.transform, hint: el.style.willChange }; });
  assert.deepEqual(let_go, { transform: '', hint: '' }, 'a window let go keeps its transform or its layer hint');
  assert.deepEqual(await rectOf(4), { ...start, x: start.x + 40, y: start.y - up });
}
aHeldWindowMovesOnItsOwnLayer.colourBlind = true;

/** What the start bar's first button says in each look (the look says whether the word is written) and is called. */
const START = { classic: { text: 'Start', name: 'Start' }, ledge: { text: '', name: 'Start' }, altitude: { text: '', name: 'Start' } };

async function startCarriesTheWorkspaceMark({ page, url, viewport, look }) {
  await page.goto(url('desk-two-windows'));
  const mark = page.getByTestId('desk-brand').first();
  await mark.waitFor();
  await settled(page);
  const m = await page.evaluate(`(() => { ${boxSrc}
    const mark = document.querySelector('[data-testid="desk-brand"]');
    const button = mark.closest('button');
    const lum = (rgb) => { const [r, g, b] = rgb.match(/[\\d.]+/g).slice(0, 3).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const probe = document.createElement('canvas').getContext('2d');
    const rgbOf = (colour) => { probe.fillStyle = colour; probe.fillRect(0, 0, 1, 1); const d = probe.getImageData(0, 0, 1, 1).data; return 'rgb(' + d[0] + ',' + d[1] + ',' + d[2] + ')'; };
    const chip = lum(rgbOf(getComputedStyle(mark).backgroundColor));
    const ink = lum(rgbOf(getComputedStyle(mark.querySelector('path') ?? mark)[mark.querySelector('path') === null ? 'color' : 'stroke']));
    return { mark: box(mark), button: box(button), name: button.getAttribute('aria-label'), brand: mark.dataset.brand, logo: mark.querySelector('svg, img') !== null, contrast: (Math.max(chip, ink) + 0.05) / (Math.min(chip, ink) + 0.05), text: button.innerText.trim() };
  })()`);
  assert.equal(m.brand, 'citadel', 'a workspace with no logo does not show the Citadel mark');
  assert.ok(m.logo, 'the mark draws nothing');
  assert.ok(m.mark.w >= 20 && m.mark.h >= 20, `the mark is ${m.mark.w}x${m.mark.h}`);
  assert.ok(m.mark.x >= m.button.x && m.mark.right <= m.button.right && m.mark.y >= m.button.y && m.mark.bottom <= m.button.bottom, 'the mark overhangs its button');
  assert.ok(m.button.h >= 44, `the button is ${m.button.h}px high`);
  assert.ok(m.contrast >= 4.5, `the mark's ink on its chip is ${m.contrast.toFixed(2)}:1`);
  if (phoneOf(viewport)) assert.equal(m.name, 'All apps');
  else { assert.equal(m.text, START[look].text); assert.ok(m.name.startsWith(START[look].name), `the menu's button is named "${m.name}"`); }
}

/** The looks there are (lib/desktop/looks/look-spec.ts LOOK_IDS; a look missing here is caught by looks-are-all-checked below). */
export const LOOKS = ['classic', 'ledge', 'altitude'];
/**
 * Every check, once per look: the same behaviour asked of each, not a copy of the test. A check is
 * handed `look` and an address that draws its scenario in it.
 */
export const forEveryLook = (checks) => Object.fromEntries(Object.entries(checks).flatMap(([name, check]) => LOOKS.map((look) => {
  const run = (given) => check({ ...given, look, url: (scenario) => `${given.url(scenario)}&look=${look}` });
  if (check.colourBlind === true) run.colourBlind = true;
  return [look === 'classic' ? name : `${name} (${look})`, run];
})));

const DESK = { plusOpensEachPersonsDesktop, theLauncherNamesWhatItOpens, aHeldWindowMovesOnItsOwnLayer, startCarriesTheWorkspaceMark, ...DESKTOP_GROUND_CHECKS, ...DESKTOP_GROUND_MENU_CHECKS, ...DESKTOP_MENU_MOVES_CHECKS, ...DESKTOP_RESIZE_CHECKS, ...DESKS_CHECKS, ...WINDOW_PEOPLE_CHECKS, ...DESKTOP_EDGE_CHECKS, ...DESKTOP_FRAME_CHECKS, ...PANE_FULLSCREEN_CHECKS, ...EXPLORER_CHECKS };
export const DESKTOP_CHECKS = { ...forEveryLook(DESK), ...DESKTOP_BAR_CHECKS, ...DESKTOP_SUSPENDED_CHECKS, ...DESKTOP_LOOK_CHECKS };

import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';
import { newParityContext } from '../ci-parity.mjs';
import { forEveryStyle } from './start-bar-styles.mjs';

/**
 * A bar that sinks under a full-screen window (Filament) leaves a way back that can be seen and
 * reached: a line at the foot with a light for every window and a lip that rises from it. A
 * mouse over the line, a finger on the lip, and the keyboard each bring the dock back, and each
 * can send it away again. Sunk, the dock takes no press meant for the window.
 */
const phoneOf = (viewport) => viewport.width < 768;
const START = '[data-testid="desk-start"]';
/** Whether the dock is up: its Start is what a press at Start's middle would land on. */
const up = (page) => page.evaluate((selector) => {
  const start = document.querySelector(selector), r = start.getBoundingClientRect();
  const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return hit !== null && start.contains(hit) && Number(getComputedStyle(start.closest('.sb')).opacity) === 1;
}, START);
const waitUp = (page, want, why) => page.waitForFunction(({ selector, want: wanted }) => {
  const start = document.querySelector(selector), r = start.getBoundingClientRect();
  const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return (hit !== null && start.contains(hit) && Number(getComputedStyle(start.closest('.sb')).opacity) === 1) === wanted;
}, { selector: START, want }, { timeout: 5000 }).catch(() => assert.fail(why));
async function sunk(page, address) {
  await page.goto(address);
  await page.getByTestId('desk-filament').waitFor();
  await settled(page);
  // The stage measures itself after it is drawn (a ResizeObserver), and the window in front is laid in what it measured:
  // for a moment after the page has settled the window can still be the size of the room before. Seen in CI once, 16px
  // too tall. The desktop is looked at once it has laid itself out; a window that stays under the line still fails below.
  await page.waitForFunction(() => document.querySelector('[data-testid="desk-window-1"]').getBoundingClientRect().bottom <= document.querySelector('[data-testid="desk-filament"]').getBoundingClientRect().y + 0.5, null, { timeout: 5000 }).catch(() => undefined);
}

async function aSunkBarLeavesAWayBackForAMouseAndAKey({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  await sunk(page, url('bar-maximised', '&call&vpn=blocked'));
  const line = page.getByTestId('desk-filament');
  assert.equal(await up(page), false, 'under a full-screen window the dock still takes presses meant for the window');
  const seen = await line.evaluate((el) => {
    const r = el.getBoundingClientRect(), lip = el.querySelector('.sb-lip').getBoundingClientRect();
    return { foot: Math.round(innerHeight - r.bottom), wide: r.width, lights: el.querySelectorAll('.sb-line-lights s').length, front: el.querySelectorAll('.sb-line-lights s[data-standing="front"]').length, time: el.querySelector('.sb-num').textContent.trim(), lip: { w: lip.width, h: lip.height, above: r.y - lip.y }, windowEnds: document.querySelector('[data-testid="desk-window-1"]').getBoundingClientRect().bottom, top: r.y };
  });
  assert.deepEqual([seen.foot, seen.wide, seen.lights, seen.front], [0, viewport.width, 5, 1], 'the line stands at the foot, as wide as the screen, with a light for each of the five windows and one of them in front');
  assert.match(seen.time, /\d/, 'the line does not say the time');
  assert.ok(seen.lip.w >= 44 && seen.lip.above >= 12, `the lip that says the line can be pressed is ${seen.lip.w}px wide and rises ${seen.lip.above}px`);
  assert.ok(seen.windowEnds <= seen.top + 0.5, `the window ends at ${seen.windowEnds}px, under the line that begins at ${seen.top}px`);

  // A mouse: over the line the dock comes up; it stays while the mouse is on it, and goes when the mouse has left both.
  const box = await line.boundingBox();
  await page.mouse.move(box.x + 200, box.y + box.height / 2);
  await waitUp(page, true, 'the mouse is over the line and the dock did not come up');
  const start = await page.locator(START).boundingBox();
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2, { steps: 6 });
  await waitUp(page, true, 'the dock sank while the mouse was on it');
  await page.mouse.move(400, 300, { steps: 4 });
  await waitUp(page, false, 'the mouse left the dock and the line, and the dock stayed over the window');

  // The keyboard: the line is a button. Pressed, the focus goes into the dock, which holds it up; Escape sends it away and the focus back.
  await line.focus();
  await page.keyboard.press('Enter');
  await waitUp(page, true, 'the line was pressed by the keyboard and the dock did not come up');
  assert.equal(await page.evaluate((selector) => document.activeElement === document.querySelector(selector), START), true, 'after the line is pressed by the keyboard the focus is not on Start');
  await page.keyboard.press('Escape');
  await waitUp(page, false, 'Escape did not send the dock away');
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.testid), 'desk-filament', 'after Escape the focus is not back on the line');
  // And without the line: anything in the dock that takes the focus brings the dock up with it.
  await page.evaluate((selector) => document.querySelector(selector).focus(), START);
  await waitUp(page, true, 'Start has the focus and is not shown');
}
aSunkBarLeavesAWayBackForAMouseAndAKey.bars = ['filament'];

async function aSunkBarLeavesAWayBackForAFinger({ page, url, viewport }) {
  if (phoneOf(viewport)) return;
  const context = await newParityContext(page.context().browser(), { viewport, hasTouch: true, reducedMotion: 'reduce' });
  try {
    const touch = await context.newPage();
    await sunk(touch, url('bar-maximised', '&call&vpn=on'));
    const target = await touch.getByTestId('desk-filament').evaluate((el) => {
      const r = el.getBoundingClientRect(), lip = el.querySelector('.sb-lip').getBoundingClientRect();
      return { x: lip.x, y: lip.y, w: lip.width, h: r.bottom - lip.y };
    });
    assert.ok(target.w >= 44 && target.h >= 44, `what a finger presses to bring the dock back is ${target.w}x${target.h}px; it needs 44x44`);
    // Its uppermost corner is still the line's: a press there lands on it and on nothing of the window.
    const lands = await touch.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-testid="desk-filament"]') !== null, { x: target.x + 4, y: target.y + 3 });
    assert.ok(lands, 'a press at the top of the lip lands on something else');
    // The press is the line's alone: the dock, coming up under the finger, must not take it (it once switched the desktop).
    const pressed = () => touch.evaluate(() => ({ desk: document.querySelector('.sb .sb-desk[aria-current="true"]')?.textContent.trim(), front: document.querySelector('.sb [aria-pressed="true"]')?.dataset.testid, menus: document.querySelectorAll('[role="menu"], [role="dialog"]').length }));
    const before = await pressed();
    await touch.evaluate(() => { window.__pressLanded = []; document.addEventListener('click', (event) => window.__pressLanded.push(event.target.closest('[data-testid="desk-filament"]') !== null ? 'the line' : (event.target.closest('.sb') !== null ? 'the dock' : 'elsewhere')), true); });
    await touch.touchscreen.tap(target.x + target.w / 2, target.y + 10);
    await waitUp(touch, true, 'the lip was pressed and the dock did not come up');
    assert.deepEqual(await touch.evaluate(() => window.__pressLanded), ['the line'], 'the press on the lip landed elsewhere: the dock came up under the finger and took it');
    assert.deepEqual(await pressed(), before, 'the press on the lip went on to something in the dock');
    assert.equal(await touch.getByTestId('desk-filament').getAttribute('aria-expanded'), 'true');
    await touch.touchscreen.tap(300, 200);
    await waitUp(touch, false, 'a press elsewhere did not send the dock away');
    assert.equal(await touch.getByTestId('desk-filament').getAttribute('aria-expanded'), 'false');
  } finally { await context.close(); }
}
aSunkBarLeavesAWayBackForAFinger.bars = ['filament'];

export const START_BAR_SUNK_CHECKS = forEveryStyle({ aSunkBarLeavesAWayBackForAMouseAndAKey, aSunkBarLeavesAWayBackForAFinger });

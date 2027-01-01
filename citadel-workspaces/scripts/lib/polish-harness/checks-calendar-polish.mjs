import { strict as assert } from 'node:assert';
import { choose, home, onPage, settled, startTask } from './calendar-home-probe.mjs';
import { layerTakesKeys } from '../layer-takes-keys.mjs';

/**
 * The Calendar's finer points, in a real engine (scenario `calendar-home`): Find a time's step 4
 * never widens what scrolls around it while it slides in, and its length takes a custom one by
 * keyboard; a half-hour event says its time and name inside its own box; right-clicking the week
 * offers an event at the slot under the pointer; and an event opens in a popover beside its chip,
 * inside the screen, with its video call as a button.
 */

/** Into Find a time's step 3 with bob asked. */
async function toLength(page) {
  await startTask(page, 'find');
  await page.getByTestId('calendar-guide-person-bob').click();
  await page.getByTestId('calendar-guide-next').click();
  await onPage(page, 'find.length', 'Step 2 of 5');
}

async function stepFourNeverScrollsSideways({ page, url, viewport }) {
  await home(page, url, viewport);
  await toLength(page);
  await choose(page, '30');
  await page.evaluate(() => {
    window.__wider = [];
    const t0 = performance.now();
    const tick = () => {
      const slides = document.querySelector('[data-testid="calendar-guide-slides"]');
      if (slides !== null && slides.scrollWidth > slides.clientWidth) window.__wider.push(`${Math.round(performance.now() - t0)}ms: ${slides.scrollWidth} > ${slides.clientWidth}`);
      const doc = document.documentElement.scrollWidth - window.innerWidth;
      if (doc > 0) window.__wider.push(`${Math.round(performance.now() - t0)}ms: the page by ${doc}px`);
      if (performance.now() - t0 < 900) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await choose(page, 'next');
  await onPage(page, 'find.slot', 'Step 4 of 5');
  await page.waitForFunction(() => window.__wider !== undefined && performance.now() > 0, undefined, { timeout: 2000 });
  await page.waitForTimeout(950);
  await settled(page);
  const wider = await page.evaluate(() => window.__wider);
  assert.deepEqual(wider.slice(0, 3), [], 'the step sliding in made what holds it wider than it is');
  const animated = await page.evaluate(() => document.querySelector('[data-testid="calendar-guide-stage"] > div')?.className ?? '');
  assert.match(animated, /slide-in-from-right/, 'going on, the step comes in from the right');
}

async function aCustomLengthIsSetByKeyboard({ page, url, viewport }) {
  await home(page, url, viewport);
  await toLength(page);
  await choose(page, 'custom');
  const dialog = page.getByTestId('calendar-custom-length');
  await dialog.waitFor({ state: 'visible' });
  await layerTakesKeys(page);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  // The dialog gives focus back in a timer set as it leaves (Radix's FocusScope), so not yet when it is detached.
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-testid') === 'calendar-guide-choice-custom', undefined, { timeout: 2000 })
    .catch((error) => { throw new Error('Escape gives focus back to Custom…', { cause: error }); });
  await page.keyboard.press('Enter');
  await dialog.waitFor({ state: 'visible' });
  await settled(page);
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'calendar-custom-length-hours', 'the hours field has focus');
  const box = await dialog.boundingBox();
  assert.ok(box !== null && box.x >= 0 && box.x + box.width <= viewport.width, 'the dialog fits the screen');
  await page.keyboard.type('10');
  assert.equal(await page.getByTestId('calendar-custom-length-use').isDisabled(), true, 'ten hours is longer than a working day');
  assert.match(await page.getByTestId('calendar-custom-length-said').textContent(), /at most 9 hours/);
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Tab');
  await page.keyboard.type('15');
  assert.match(await page.getByTestId('calendar-custom-length-said').textContent(), /1 hour 15 minutes/);
  await page.keyboard.press('Enter');
  await dialog.waitFor({ state: 'detached' });
  await choose(page, 'next');
  await onPage(page, 'find.slot', 'Step 4 of 5');
  await settled(page);
  await page.locator('[data-testid^="calendar-guide-choice-"]').first().click();
  await onPage(page, 'find.confirm', 'Step 5 of 5');
  assert.match(await page.getByTestId('calendar-guide-summary').textContent(), /for 1 hour 15 minutes\.$/);
}

async function toWeek(page) {
  await page.getByRole('button', { name: 'Week', exact: true }).click();
  await page.getByTestId('calendar-day-hours').first().waitFor({ state: 'visible' });
  await settled(page);
}

async function aHalfHourEventSaysItsTimeAndNameInItsBox({ page, url, viewport }) {
  if (viewport.width < 640) return; // A phone's hour is 96px, so its half hour holds two lines already.
  await home(page, url, viewport);
  await toWeek(page);
  const chip = page.locator('[data-testid="calendar-day-hours"] button', { hasText: 'Standup' }).first();
  await chip.scrollIntoViewIfNeeded();
  const geo = await chip.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const title = el.querySelector('[data-testid="calendar-chip-title"]');
    const t = title.getBoundingClientRect();
    const range = document.createRange();
    range.selectNodeContents(title);
    const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
    return { box: box.toJSON(), title: t.toJSON(), lines, cut: title.scrollWidth > title.clientWidth || getComputedStyle(title).textOverflow === 'ellipsis' };
  });
  assert.ok(geo.title.height > 0 && geo.title.width > 0, 'the name is drawn');
  assert.ok(geo.title.top >= geo.box.top - 0.5 && geo.title.bottom <= geo.box.bottom + 0.5, `the name sits inside its box: ${JSON.stringify(geo)}`);
  assert.ok(geo.title.left >= geo.box.left - 0.5 && geo.title.right <= geo.box.right + 0.5, 'and across');
  assert.equal(geo.lines, 1, 'time and name share one line');
  // Hovered, it opens downward and its whole name shows.
  await chip.hover();
  await settled(page);
  const open = await chip.evaluate((el) => {
    const title = el.querySelector('[data-testid="calendar-chip-title"]');
    return { height: el.getBoundingClientRect().height, cut: title.scrollWidth > title.clientWidth + 0.5, inside: title.getBoundingClientRect().bottom <= el.getBoundingClientRect().bottom + 0.5 };
  });
  assert.ok(open.height >= 63.5, `hovered, it opens downward: ${open.height}px`);
  assert.equal(open.cut, false, 'hovered, its name is not cut');
  assert.equal(open.inside, true, 'and stays inside its box');
}

async function rightClickingTheWeekMakesAnEventAtThatTime({ page, url, viewport }) {
  await home(page, url, viewport);
  await toWeek(page);
  const column = page.getByTestId('calendar-day-hours').first();
  await column.scrollIntoViewIfNeeded();
  const box = await column.boundingBox();
  const hour = box.height / 24;
  await column.click({ button: 'right', position: { x: box.width / 2, y: hour * 14 + hour * 0.6 } });
  const item = page.getByTestId('calendar-new-event-here');
  await item.waitFor({ state: 'visible' });
  await settled(page);
  assert.match(await item.textContent(), /2:30/, 'offers the slot under the pointer');
  const ib = await item.boundingBox();
  assert.ok(ib.height >= 44, `the menu item is a full target: ${JSON.stringify(ib)}`);
  await item.click();
  const start = page.locator('[data-testid="calendar-event-editor"] input[type="time"]').first();
  await start.waitFor({ state: 'visible' });
  assert.equal(await start.inputValue(), '14:30', 'the new event starts there');
  assert.equal(await page.locator('[data-testid="calendar-event-editor"] input[type="time"]').nth(1).inputValue(), '15:30', 'for an hour');
}

async function anEventOpensBesideItsChip({ page, url, viewport }) {
  await home(page, url, viewport);
  await toWeek(page);
  const chip = page.locator('[data-testid="calendar-day-hours"] button', { hasText: 'Vendor sync' }).first();
  await chip.scrollIntoViewIfNeeded();
  await chip.click();
  const pop = page.getByTestId('calendar-event-popover');
  await pop.waitFor({ state: 'visible' });
  await settled(page);
  const p = await pop.boundingBox();
  const c = await chip.boundingBox();
  assert.ok(p.x >= 0 && p.y >= 0 && p.x + p.width <= viewport.width + 0.5 && p.y + p.height <= viewport.height + 0.5, `the popover is on the screen: ${JSON.stringify(p)}`);
  const w = Math.min(p.x + p.width, c.x + c.width) - Math.max(p.x, c.x);
  const h = Math.min(p.y + p.height, c.y + c.height) - Math.max(p.y, c.y);
  assert.ok(viewport.width < 640 || !(w > 1 && h > 1), 'on a desktop it does not cover the event it describes');
  const join = page.locator('[data-testid="calendar-event-video"] a');
  assert.equal(await join.count(), 1, 'the Meet link is a join button');
  assert.ok((await join.boundingBox()).height >= 44, 'a full target');
  assert.match(await join.textContent(), /Join Google Meet/);
  assert.match(await page.getByTestId('calendar-event-facts').textContent(), /bob/, 'and who is in it');
  assert.equal(await join.getAttribute('href'), 'https://meet.google.com/abc-defg-hij');
  assert.equal(await join.getAttribute('rel'), 'noopener noreferrer');
  await page.keyboard.press('Escape');
  await pop.waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.includes('Vendor sync')), true, 'focus goes back to the event');
}

export const CALENDAR_POLISH_CHECKS = { aCustomLengthIsSetByKeyboard, aHalfHourEventSaysItsTimeAndNameInItsBox, rightClickingTheWeekMakesAnEventAtThatTime, anEventOpensBesideItsChip };
export const CALENDAR_MOTION_CHECKS = { stepFourNeverScrollsSideways };

import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';

const settled = (page) => page.waitForFunction(() => document.getAnimations().every((a) => a.playState === 'finished' || a.playState === 'idle'), undefined, { timeout: 5000 });
const focusedDate = (page) => page.evaluate(() => document.activeElement?.getAttribute('data-date') ?? null);
const tabStops = (grid) => grid.locator('[role="gridcell"][tabindex="0"]').count();

async function open(page, url, scenario, width, height) {
  await page.setViewportSize({ width, height });
  await page.goto(url(scenario));
  await page.getByTestId('calendar-tab').waitFor({ state: 'visible' });
  await settled(page);
}

/**
 * Every day of the month is reached by keyboard alone (design §3.10): Tab enters the grid on the
 * focused day; the arrows walk to every other day, focus following each; the grid stays one tab
 * stop throughout, and one Tab leaves it.
 */
async function everyDayOfTheMonthIsReachableByKeyboard({ page, url, viewport }) {
  await open(page, url, 'calendar-month', viewport.width, viewport.height);
  const grid = page.getByTestId('calendar-month-grid');
  for (let presses = 0; presses < 40 && (await focusedDate(page)) === null; presses += 1) await page.keyboard.press('Tab');
  assert.equal(await focusedDate(page), '2024-07-16', 'Tab does not enter the grid on the focused day');
  const visited = new Set(['2024-07-16']);
  const walk = async (key, presses) => {
    for (let i = 0; i < presses; i += 1) {
      await page.keyboard.press(key);
      const date = await focusedDate(page);
      assert.ok(date !== null, `after ${key}, focus left the grid's days`);
      assert.equal(await tabStops(grid), 1, `after ${key} to ${date}, the grid is not exactly one tab stop`);
      visited.add(date);
    }
  };
  await walk('ArrowLeft', 15);
  await walk('ArrowRight', 30);
  const july = Array.from({ length: 31 }, (_, i) => `2024-07-${String(i + 1).padStart(2, '0')}`);
  const missed = july.filter((d) => !visited.has(d));
  assert.deepEqual(missed, [], `days the keyboard never reached: ${missed.join(', ')}`);
  await page.keyboard.press('Tab');
  assert.equal(await grid.evaluate((g) => g.contains(document.activeElement)), false, 'one Tab does not leave the grid');
}

/**
 * Each view at 375px and on a desktop: no sideways scroll, nothing past the pane's edges, and
 * every control a finger reaches at least 44 by 44 px (set in px; the root is 14px).
 */
const TARGETS = '[data-testid="calendar-tab"] button, [data-testid="calendar-tab"] [role="gridcell"]';
const fits = (scenario) => async ({ page, url, viewport }) => {
  const width = viewport.width < 600 ? 375 : viewport.width;
  await open(page, url, scenario, width, viewport.height);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `the page scrolls sideways by ${overflow}px`);
  const tab = await page.getByTestId('calendar-tab').boundingBox();
  const toolbar = await page.getByTestId('calendar-toolbar').locator('button').evaluateAll((nodes) => nodes.map((n) => ({ id: n.textContent || n.getAttribute('aria-label'), ...n.getBoundingClientRect().toJSON() })));
  for (const b of toolbar) {
    assert.ok(b.width >= 44 && b.height >= 44, `${b.id} is a ${b.width}x${b.height} target`);
    assert.ok(b.x >= tab.x - 0.5 && b.x + b.width <= tab.x + tab.width + 0.5, `${b.id} overhangs the calendar`);
  }
  if (width === 375) {
    const small = await page.locator(TARGETS).evaluateAll((nodes) => nodes
      .filter((n) => n.getClientRects().length > 0)
      .map((n) => ({ id: n.getAttribute('aria-label') ?? n.textContent, ...n.getBoundingClientRect().toJSON() }))
      .filter((r) => r.width < 44 || r.height < 44));
    assert.deepEqual(small, [], `targets under 44px at 375px: ${JSON.stringify(small.slice(0, 3))}`);
  }
};

/** axe finds nothing serious or critical in a view, measured at rest. */
const accessible = (scenario) => async ({ page, url, viewport }) => {
  await open(page, url, scenario, viewport.width, viewport.height);
  const result = await new AxeBuilder({ page }).include('[data-testid="calendar-tab"]').analyze();
  const serious = result.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  assert.deepEqual(serious.map((v) => `${v.id}: ${v.nodes.length}`), [], `axe: ${serious.map((v) => `${v.id} at ${v.nodes[0]?.target}`).join('; ')}`);
};

/**
 * With the node's zone beside the member's, Week shows two rulers. On a phone the days scroll
 * sideways under them, and both rulers stayed pinned at left 0, one drawn over the other (the
 * audit read "9:08 AM" where 9:00 and 8:00 overprinted). Scrolled, the rulers sit side by side and
 * a day scrolled to (where a phone's snap lands it) starts where the second ruler ends, not under it,
 * and on a phone ends at the pane's edge.
 */
async function theTwoRulersSitSideBySide({ page, url, viewport }) {
  await open(page, url, 'calendar-week', viewport.width, viewport.height);
  const view = page.getByTestId('calendar-week-view');
  // Brought into view the way a snap lands it: at the scroller's start, less its scroll padding.
  await view.locator('[data-testid="calendar-day-column"]').nth(2).evaluate((day) => day.scrollIntoView({ block: 'nearest', inline: 'start' }));
  await page.waitForTimeout(300);
  const m = await view.evaluate((el) => {
    const rulers = [...el.querySelectorAll('[data-testid="calendar-time-ruler"]')].map((r) => r.getBoundingClientRect());
    const edge = Math.max(...rulers.map((r) => r.right));
    const day = el.querySelectorAll('[data-testid="calendar-day-column"]')[2].getBoundingClientRect();
    return { rulers: rulers.map((r) => [Math.round(r.left), Math.round(r.right)]), edge, snapped: day.left, dayEnd: day.right, paneEnd: el.getBoundingClientRect().right, scrolled: el.scrollLeft };
  });
  assert.equal(m.rulers.length, 2, 'the scenario shows the member\'s ruler and the node\'s');
  const [first, second] = m.rulers;
  assert.ok(second[0] >= first[1] - 0.5, `the node's ruler [${second}] is drawn over the member's [${first}] after scrolling ${m.scrolled}px`);
  if (m.scrolled > 0) assert.ok(m.snapped >= m.edge - 1, `the day scrolled to starts at ${Math.round(m.snapped)}px, under the rulers that end at ${Math.round(m.edge)}px`);
  if (viewport.width < 640) assert.ok(m.dayEnd <= m.paneEnd + 1, `on a phone the day is one pane wide beside the rulers, but runs ${Math.round(m.dayEnd - m.paneEnd)}px past it`);
}

/** Each ruler's zone heading against the visible part of the scroller, scrolled to the evening. */
async function rulerHeadings(page, view) {
  const scroller = page.getByTestId(`calendar-${view}-view`);
  await scroller.waitFor({ state: 'visible' });
  return scroller.evaluate(async (el) => {
    el.scrollTop = el.scrollHeight;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const pane = el.getBoundingClientRect();
    const shown = { top: pane.top + el.clientTop, bottom: pane.top + el.clientTop + el.clientHeight };
    return [...el.querySelectorAll('[data-testid="calendar-time-ruler"]')].map((ruler) => {
      const head = ruler.firstElementChild.getBoundingClientRect();
      return { text: ruler.firstElementChild.textContent.trim(), inView: head.top >= shown.top - 0.5 && head.bottom <= shown.bottom + 0.5, top: Math.round(head.top - shown.top) };
    });
  });
}

/**
 * With the node's zone beside the member's, Week and Day each label their two rulers with their zones,
 * and the labels stay in view however far the hours scroll: the rulers were as tall as the pane, not as
 * their hours, so a heading pinned inside one scrolled away with it once the view opened at 8 AM on a
 * phone, leaving two unnamed columns of times. One zone draws one ruler, headed by its zone.
 */
async function theTwoRulersStayLabelled({ page, url, viewport }) {
  for (const view of ['week', 'day']) {
    await open(page, url, 'calendar-week', viewport.width, viewport.height);
    if (view === 'day') await page.getByRole('button', { name: 'Day', exact: true }).first().click();
    const heads = await rulerHeadings(page, view);
    assert.equal(heads.length, 2, `${view}: the scenario shows the member's ruler and the node's`);
    assert.ok(heads.every((h) => h.text.length > 0) && heads[0].text !== heads[1].text, `${view}: the rulers are headed ${JSON.stringify(heads.map((h) => h.text))}`);
    for (const h of heads) assert.ok(h.inView, `${view}: scrolled to the evening, the ${h.text} ruler's label is ${-h.top}px above the pane`);
  }
  await open(page, url, 'calendar-day', viewport.width, viewport.height);
  const one = await rulerHeadings(page, 'day');
  assert.equal(one.length, 1, 'one zone draws one ruler');
  assert.ok(one[0].text.length > 0, 'the one ruler is headed by its zone');
}

export const CALENDAR_CHECKS = {
  everyDayOfTheMonthIsReachableByKeyboard,
  theTwoRulersSitSideBySide,
  theTwoRulersStayLabelled,
  theMonthFits: fits('calendar-month'),
  theWeekFits: fits('calendar-week'),
  theDayFits: fits('calendar-day'),
  theAgendaFits: fits('calendar-agenda'),
  theMonthIsAccessible: accessible('calendar-month'),
  theWeekIsAccessible: accessible('calendar-week'),
  theDayIsAccessible: accessible('calendar-day'),
  theAgendaIsAccessible: accessible('calendar-agenda'),
};

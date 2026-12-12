import { strict as assert } from 'node:assert';
import { home, settled } from './calendar-home-probe.mjs';

/**
 * What the owner reported of the Calendar tab, in a real engine (scenario `calendar-home`):
 * an Agenda row's time never runs under its title, and shows the member's own time alone (where
 * the event was made is said in its details, in words); an event's details open at the row that
 * opened them, inside the screen; and a day of the month opens that day alone, headed by its date,
 * with Back (the control and the browser's) returning to the month it came from.
 */

const PACIFIC = 'West coast sync';

async function toView(page, name) {
  await page.getByRole('button', { name, exact: true }).click();
  await settled(page);
}

/** The left and right edges of a row's time and title, and the text of its time. */
const rowParts = (row) => row.evaluate((r) => {
  const time = r.querySelector('[data-testid="calendar-chip-time"]');
  const title = r.querySelector('[data-testid="calendar-chip-title"]');
  // The time's text, not its box: a box too narrow lets the text run on past it, under the title.
  const timeRight = Math.max(time.getBoundingClientRect().right, ...[...time.children].map((c) => c.getBoundingClientRect().right));
  const n = title.getBoundingClientRect();
  return { timeRight, titleLeft: n.left, time: time.textContent, row: r.getBoundingClientRect().toJSON() };
});

async function anAgendaRowsTimeNeverRunsUnderItsTitle({ page, url, viewport }) {
  await home(page, url, viewport);
  await toView(page, 'Agenda');
  const rows = page.getByTestId('calendar-agenda-view').getByTestId('calendar-event-chip');
  const n = await rows.count();
  assert.ok(n >= 3, `the agenda lists the week's events (${n})`);
  for (let i = 0; i < n; i += 1) {
    const p = await rowParts(rows.nth(i));
    assert.ok(p.timeRight <= p.titleLeft + 0.5, `row ${i}: its time (${p.time}, right edge ${p.timeRight}) runs under its title (left edge ${p.titleLeft})`);
  }
  const pacific = await rowParts(rows.filter({ hasText: PACIFIC }).first());
  assert.match(pacific.time, /^\d{1,2}:\d{2}\s?[AP]M\s?EDT$/, `the Pacific-made row shows the member's time alone: "${pacific.time}"`);
}

async function anEventsDetailsOpenAtItsRow({ page, url, viewport }) {
  await home(page, url, viewport);
  await toView(page, 'Agenda');
  const row = page.getByTestId('calendar-agenda-view').getByTestId('calendar-event-chip').filter({ hasText: PACIFIC }).first();
  await row.scrollIntoViewIfNeeded();
  await row.click();
  const pop = page.getByTestId('calendar-event-popover');
  await pop.waitFor({ state: 'visible' });
  await settled(page);
  const p = await pop.boundingBox();
  const r = await row.boundingBox();
  assert.ok(p.x >= 0 && p.y >= 0 && p.x + p.width <= viewport.width + 0.5 && p.y + p.height <= viewport.height + 0.5, `the details are on the screen: ${JSON.stringify(p)}`);
  // At the row: starting inside its width, and just below or above it (8px), never covering it.
  assert.ok(p.x >= r.x - 0.5 && p.x <= r.x + r.width, `the details start inside the row's width: details at x ${p.x}, row ${r.x} to ${r.x + r.width}`);
  const below = Math.abs(p.y - (r.y + r.height + 8));
  const above = Math.abs(p.y + p.height - (r.y - 8));
  assert.ok(Math.min(below, above) <= 2, `the details sit against the row: ${JSON.stringify({ details: p, row: r })}`);
  assert.equal(await page.getByTestId('calendar-scheduled-in').textContent(), 'Scheduled in Pacific time');
}

async function aMonthDayOpensThatDayAloneAndBackReturns({ page, url, viewport }) {
  await home(page, url, viewport);
  await toView(page, 'Month');
  const heading = page.getByTestId('calendar-heading');
  assert.equal(await heading.textContent(), 'July 2024');
  const openTheDay = async () => {
    // The day's own space, below its events: a click on an event opens that event instead.
    const cell = page.locator('[data-testid="calendar-day-cell"][data-date="2024-07-17"]');
    const box = await cell.boundingBox();
    await cell.click({ position: { x: box.width / 2, y: box.height - 4 } });
    await page.getByTestId('calendar-back').waitFor({ state: 'visible' });
    await settled(page);
    assert.match(await heading.textContent(), /July 17, 2024/, 'headed by the exact date');
    assert.equal(await page.getByTestId('calendar-month-grid').count(), 0, 'the month is gone');
    assert.equal(await page.getByTestId('calendar-agenda-view').count(), 0, 'not the month as a list');
    const shown = await page.getByTestId('calendar-event-chip').allTextContents();
    assert.ok(shown.some((t) => t.includes(PACIFIC)), `that day's events: ${shown.join(' | ')}`);
    assert.ok(!shown.some((t) => t.includes('Vendor sync')), `no other day's events: ${shown.join(' | ')}`);
    const back = await page.getByTestId('calendar-back').boundingBox();
    assert.ok(back.width >= 44 && back.height >= 44 && back.x >= 0 && back.x + back.width <= viewport.width, `Back is a full target on screen: ${JSON.stringify(back)}`);
  };
  const toTheMonth = async (how) => {
    await page.getByTestId('calendar-month-grid').waitFor({ state: 'visible' });
    assert.equal(await heading.textContent(), 'July 2024', `${how} returns to the same month`);
    assert.equal(await page.getByTestId('calendar-back').count(), 0, `${how}: no Back once there`);
  };
  await openTheDay();
  assert.match(await page.getByTestId('calendar-back').textContent(), /Back to July 2024/);
  await page.getByTestId('calendar-back').click();
  await toTheMonth('the Back control');
  await openTheDay();
  await page.goBack();
  await toTheMonth("the browser's Back");
}

/**
 * A day's heading in the Agenda is a piece of the surface it stands on: painted as the sheet's own
 * tinted bars are (the "over" surface), rounded, never the page's opaque ground laid across the tint
 * as a strip. It keeps that look while it sticks, with the day's rows passing under it. And a row on a
 * later day of an event that crossed midnight says when it ends ("Until 2:00 AM"), after which the
 * day's rows are in the order of their times.
 */
async function anAgendaDayHeadingBelongsToItsSurface({ page, url, viewport }) {
  await home(page, url, viewport);
  await toView(page, 'Agenda');
  const view = page.getByTestId('calendar-agenda-view');
  const m = await view.evaluate((v) => {
    const probe = document.createElement('div');
    probe.dataset.surface = 'over';
    v.append(probe);
    const over = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const head = v.querySelector('[data-testid="calendar-agenda-day-heading"]');
    const cs = getComputedStyle(head);
    const material = document.documentElement.dataset.material ?? 'classic';
    return { material, over, bg: cs.backgroundColor, radius: parseFloat(cs.borderTopLeftRadius), position: cs.position, page: getComputedStyle(document.body).backgroundColor,
      right: head.getBoundingClientRect().right, left: head.getBoundingClientRect().left, edge: window.innerWidth };
  });
  assert.equal(m.position, 'sticky');
  assert.ok(m.radius >= 4, `the heading has square corners (${m.radius}px): a strip, not a piece of the surface`);
  assert.ok(m.left >= 0 && m.right <= m.edge, `the heading leaves the screen (${m.left}..${m.right} of ${m.edge})`);
  if (m.material !== 'classic') assert.equal(m.bg, m.over, `under ${m.material} the heading is painted ${m.bg}, not the sheet's tinted surface ${m.over}`);

  const tail = view.locator('[data-agenda-day="2024-07-16"]').getByTestId('calendar-event-chip');
  const times = await tail.evaluateAll((rows) => rows.map((r) => [r.querySelector('[data-testid="calendar-chip-title"]').textContent, r.querySelector('[data-testid="calendar-chip-time"]').firstElementChild.textContent]));
  assert.deepEqual(times, [['Release night', 'Until 2:00 AM'], ['Vendor sync', '2:00 PM']], 'the day after an event that crossed midnight repeats its start');
  assert.match(await tail.first().getAttribute('aria-label'), /continues until 2:00 AM/);

  // While it sticks: scrolled so a later day's rows pass the top, a heading is pinned there, painted the same.
  const last = view.getByTestId('calendar-event-chip').last();
  await last.scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 200);
  await settled(page);
  const stuck = await view.evaluate((v) => [...v.querySelectorAll('[data-testid="calendar-agenda-day-heading"]')].map((h) => getComputedStyle(h).backgroundColor));
  assert.ok(stuck.every((bg) => bg === m.bg), 'a heading is painted differently once the list has scrolled');
}

export const CALENDAR_ROWS_CHECKS = { anAgendaDayHeadingBelongsToItsSurface, anAgendaRowsTimeNeverRunsUnderItsTitle, anEventsDetailsOpenAtItsRow, aMonthDayOpensThatDayAloneAndBackReturns };

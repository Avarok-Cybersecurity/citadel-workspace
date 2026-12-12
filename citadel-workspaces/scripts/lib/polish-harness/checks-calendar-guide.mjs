import { strict as assert } from 'node:assert';
import { choose, fitsAndReads, home, onPage, settled, shownTitles, startTask } from './calendar-home-probe.mjs';

/**
 * The Calendar's guide, "What would you like to do?" (components/calendar/guide/), in a real
 * engine: over a calendar that holds nothing its row fits and reads open, folded and mid-way, and
 * folding it is remembered on this device across a reload; over a calendar in use it has stepped back
 * into the New button's menu, the month starts high on the page and its cells say names, not times; each of its paths runs to the end and does what it said; and Back steps back
 * a page at a time, forgetting what a changed answer made moot, and leaves from the first page.
 */
/** Waits until this device's store holds `value` for the fold (guide-prefs.ts), as a reload would read it. */
const kept = (page, value) => page.waitForFunction((want) => new Promise((resolve) => {
  const open = indexedDB.open('citadel-workspace');
  open.onsuccess = () => {
    const get = open.result.transaction('keyValue').objectStore('keyValue').get('calendar.guide.minimised');
    get.onsuccess = () => { open.result.close(); resolve(get.result === want); };
    get.onerror = () => { open.result.close(); resolve(false); };
  };
  open.onerror = () => resolve(false);
}), value, { timeout: 5000 });
const newKeys = async (page, before) => (await page.evaluate(() => window.__calendarKeys())).filter((k) => !before.includes(k) && /cal\/(event|private)\//.test(k));

async function theGuideFitsAndReads({ page, url, viewport }) {
  await home(page, url, viewport, { fresh: true });
  assert.equal(await page.getByTestId('calendar-guide-tiles').locator('button').count(), 5, 'five things to do');
  await fitsAndReads(page, 'the guide row');
  await startTask(page, 'add');
  await page.getByTestId('calendar-guide-field').fill('Lunch with Sam');
  await page.getByTestId('calendar-guide-next').click();
  await choose(page, 'today');
  await onPage(page, 'add.time', 'Step 3 of 6');
  await fitsAndReads(page, 'the guide mid-way');
  await page.getByTestId('calendar-guide-close').click();
  await page.getByTestId('calendar-guide-minimise').click();
  await fitsAndReads(page, 'the guide folded');
}

async function foldingTheGuideIsRemembered({ page, url, viewport }) {
  await home(page, url, viewport, { fresh: true });
  const toggle = page.getByTestId('calendar-guide-minimise');
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  await toggle.click();
  assert.equal(await page.getByTestId('calendar-guide-tiles').count(), 0, 'folding hides the squares');
  await kept(page, true);
  await page.reload();
  await page.locator('[data-testid="calendar-guide"][data-minimised]').waitFor({ state: 'visible' });
  assert.equal(await page.getByTestId('calendar-guide').getAttribute('data-minimised'), 'true', 'still folded after a reload');
  assert.equal(await page.getByTestId('calendar-guide-tiles').count(), 0);
  assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
  await toggle.click();
  await kept(page, false);
  await page.reload();
  await page.getByTestId('calendar-guide-tiles').waitFor({ state: 'visible' });
  assert.equal(await page.getByTestId('calendar-guide').getAttribute('data-minimised'), 'false', 'shown again after a reload');
}

async function addingAnEventRunsToTheEnd({ page, url, viewport }) {
  await home(page, url, viewport);
  const before = await page.evaluate(() => window.__calendarKeys());
  await startTask(page, 'add');
  await onPage(page, 'add.title', 'Step 1 of 6');
  await page.getByTestId('calendar-guide-field').fill('Lunch with Sam');
  await page.getByTestId('calendar-guide-next').click();
  await onPage(page, 'add.day', 'Step 2 of 6');
  await choose(page, 'tomorrow');
  await choose(page, 'afternoon');
  await choose(page, '60');
  await onPage(page, 'add.who', 'Step 5 of 6');
  await choose(page, 'everyone');
  await onPage(page, 'add.confirm', 'Step 6 of 6');
  assert.match(await page.getByTestId('calendar-guide-summary').textContent(), /“Lunch with Sam”, .* for everyone on Platform\./);
  await page.getByTestId('calendar-guide-confirm').click();
  await page.getByTestId('calendar-guide-done').waitFor({ state: 'visible' });
  assert.match(await page.getByTestId('calendar-guide-done').textContent(), /^Added “Lunch with Sam” to /);
  const made = await newKeys(page, before);
  assert.equal(made.length, 1, `one event saved: ${made}`);
  const saved = await page.evaluate((key) => window.__calendarEvent(key), made[0]);
  assert.equal(saved.title, 'Lunch with Sam');
  assert.equal(Number(saved.when.once.end_ms - saved.when.once.start_ms), 3_600_000, 'an hour long');
  assert.ok((await shownTitles(page)).some((c) => c.label.startsWith('Lunch with Sam')), 'and it is on the calendar');
}

async function backStepsBackAndLeavesFromTheStart({ page, url, viewport }) {
  await home(page, url, viewport);
  await startTask(page, 'add');
  await page.getByTestId('calendar-guide-field').fill('Dentist');
  await page.getByTestId('calendar-guide-next').click();
  await choose(page, 'pick');
  await onPage(page, 'add.date', 'Step 3 of 7');
  await page.getByTestId('calendar-guide-back').click();
  await onPage(page, 'add.day', 'Step 2 of 7');
  await choose(page, 'today');
  await onPage(page, 'add.time', 'Step 3 of 6');
  await page.getByTestId('calendar-guide-back').click();
  await page.getByTestId('calendar-guide-back').click();
  await onPage(page, 'add.title', 'Step 1 of 6');
  assert.equal(await page.getByTestId('calendar-guide-field').inputValue(), 'Dentist', 'the answer given is kept');
  await page.getByTestId('calendar-guide-back').click();
  await page.getByTestId('calendar-guide-slides').waitFor({ state: 'detached' });
  assert.equal(await page.getByTestId('calendar-guide').count(), 0, 'Back on the first page of a calendar in use leaves the guide, and no row of squares takes its place');
}

async function findingATimeRunsToTheEnd({ page, url, viewport }) {
  await home(page, url, viewport);
  const before = await page.evaluate(() => window.__calendarKeys());
  await startTask(page, 'find');
  await onPage(page, 'find.people', 'Step 1 of 5');
  await page.getByTestId('calendar-guide-person-bob').click();
  await page.getByTestId('calendar-guide-next').click();
  await choose(page, '30');
  await choose(page, 'next');
  await onPage(page, 'find.slot', 'Step 4 of 5');
  await settled(page);
  await page.locator('[data-testid^="calendar-guide-choice-"]').first().click();
  await onPage(page, 'find.confirm', 'Step 5 of 5');
  assert.match(await page.getByTestId('calendar-guide-summary').textContent(), /^A meeting with bob on .* for half an hour\.$/);
  await page.getByTestId('calendar-guide-confirm').click();
  await page.getByTestId('calendar-guide-done').waitFor({ state: 'visible' });
  const made = await newKeys(page, before);
  assert.equal(made.length, 1, `one meeting saved: ${made}`);
  const saved = await page.evaluate((key) => window.__calendarEvent(key), made[0]);
  assert.deepEqual(saved.invitees.map((i) => i.member?.username), ['bob'], 'bob is asked');
}

async function seeingMyWeekRunsToTheEnd({ page, url, viewport }) {
  await home(page, url, viewport);
  await startTask(page, 'week');
  await onPage(page, 'week.which', 'Step 1 of 1');
  await choose(page, 'next');
  await page.getByTestId('calendar-guide-done').waitFor({ state: 'visible' });
  assert.equal(await page.getByTestId('calendar-guide-done').textContent(), 'Here is next week.');
  assert.equal(await page.getByRole('button', { name: 'Week', exact: true }).getAttribute('aria-pressed'), 'true', 'the week view is on');
  assert.match(await page.getByTestId('calendar-heading').textContent(), /22/, 'showing the week of the 22nd');
}

/**
 * A calendar someone has added an event to: no row of squares above it, "Showing" in its toolbar, the
 * month starting high on the page (it began 362px down an 800px window), each cell saying its event's
 * name with the time kept for hover and assistive tech, and the guide's five tasks one press away in
 * the New button's menu, reached and left by keyboard, every row a 44px target inside the window.
 */
async function aCalendarInUseStartsHigher({ page, url, viewport }) {
  const phone = viewport.width < 640;
  await home(page, url, viewport);
  assert.equal(await page.getByTestId('calendar-guide').count(), 0, 'the guide\'s row stands over a calendar that is in use');
  if (phone) await page.getByRole('button', { name: 'Month', exact: true }).click();
  await page.getByTestId('calendar-month-grid').waitFor({ state: 'visible' });
  await settled(page);
  const m = await page.evaluate(() => {
    const top = (t) => document.querySelector(`[data-testid="${t}"]`).getBoundingClientRect().top;
    const chips = [...document.querySelectorAll('[data-testid="calendar-month-grid"] [data-testid="calendar-event-chip"]')];
    return {
      startsAt: top('calendar-month-grid') - top('calendar-home'), showingInToolbar: document.querySelector('[data-testid="calendar-toolbar"] [data-testid="calendar-showing"]') !== null,
      chips: chips.map((c) => ({ text: c.textContent, title: c.title, label: c.getAttribute('aria-label'), ...((n) => ({ nameWidth: n.clientWidth, cut: n.scrollWidth > n.clientWidth + 1 }))(c.querySelector('[data-testid="calendar-chip-title"]')) })),
    };
  });
  assert.ok(m.showingInToolbar, '"Showing" has a row of its own, outside the toolbar');
  const ceiling = phone ? 260 : 140;
  assert.ok(m.startsAt <= ceiling, `the month starts ${Math.round(m.startsAt)}px below the top of the Calendar at ${viewport.width}px, more than ${ceiling}px`);
  assert.ok(m.chips.length >= 4, `only ${m.chips.length} event(s) were found in the month`);
  for (const chip of m.chips) {
    assert.ok(!/\d{1,2}:\d{2}|All day/.test(chip.text), `a month cell spends its room on the time: "${chip.text}"`);
    // A later day of an event that crossed midnight gives when it ends instead (chip-label.ts timeWords).
    assert.match(chip.title, /^((Until )?\d{1,2}:\d{2}\s[AP]M|All day) \S/, `"${chip.text}" does not give its time on hover`);
    assert.match(chip.label, /, (\d{1,2}:\d{2}\s[AP]M to |continues until \d|(continues )?all day)/, `"${chip.text}" does not say its time to assistive tech`);
  }
  // A name too long for its cell still keeps most of the cell; with the time before it, it kept a letter or two.
  const squeezed = m.chips.filter((c) => c.cut && c.nameWidth < (phone ? 24 : 80)).map((c) => `"${c.text}" ${c.nameWidth}px`);
  assert.deepEqual(squeezed, [], 'an event\'s name is cut to a few letters in its month cell');

  await page.getByTestId('calendar-new').focus();
  await page.keyboard.press('Enter');
  await page.getByTestId('calendar-new-menu').waitFor({ state: 'visible' });
  await settled(page);
  const rows = await page.getByRole('menuitem').evaluateAll((items) => items.map((i) => { const b = i.getBoundingClientRect(); return { text: i.textContent.trim(), height: b.height, left: b.left, right: b.right, top: b.top, bottom: b.bottom }; }));
  assert.deepEqual(rows.map((r) => r.text), ['New event', 'Add an event', 'Find a time with people', 'See my week', 'Import or subscribe', 'Change which calendar I’m looking at']);
  for (const r of rows) assert.ok(r.height >= 43.5 && r.left >= 0 && r.right <= viewport.width + 0.5 && r.top >= 0 && r.bottom <= viewport.height + 0.5, `"${r.text}" is ${Math.round(r.height)}px tall or leaves the window`);
  await page.keyboard.press('Escape');
  await page.getByTestId('calendar-new-menu').waitFor({ state: 'detached' });
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'calendar-new', 'Escape does not return to the New button');
  await fitsAndReads(page, 'a calendar in use');
}

export const CALENDAR_GUIDE_CHECKS = { aCalendarInUseStartsHigher, theGuideFitsAndReads, foldingTheGuideIsRemembered, addingAnEventRunsToTheEnd, backStepsBackAndLeavesFromTheStart, findingATimeRunsToTheEnd, seeingMyWeekRunsToTheEnd };

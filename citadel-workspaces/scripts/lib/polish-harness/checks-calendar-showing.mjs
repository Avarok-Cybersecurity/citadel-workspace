import { strict as assert } from 'node:assert';
import { choose, fitsAndReads, home, onPage, shownTitles } from './calendar-home-probe.mjs';

/**
 * What the Calendar shows and where it is added, in a real engine. Opened on Platform it shows
 * Platform's events only; "everything" adds Design's, Company's and the member's own, each in its
 * calendar's colour, and each calendar can be hidden. The guide's import and "which calendar"
 * paths run to the end. And the marketplace adds the shipped Calendar at every place it offers:
 * for the member, a page, the workspace, a group chat and a one-to-one chat.
 */
const ICS = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//test//EN', 'BEGIN:VEVENT', 'UID:swim-1', 'DTSTAMP:20240701T000000Z', 'DTSTART:20240720T140000Z', 'DTEND:20240720T150000Z', 'SUMMARY:Swimming', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
const has = (chips, title) => chips.some((c) => c.label.startsWith(title));
const tintOf = (chips, title) => chips.find((c) => c.label.startsWith(title))?.tint;

async function contextShowsItsOwnAndEverythingShowsAll({ page, url, viewport }) {
  await home(page, url, viewport);
  assert.equal(await page.getByTestId('calendar-mode-context').getAttribute('aria-pressed'), 'true', 'opens on this page');
  let chips = await shownTitles(page);
  assert.ok(has(chips, 'Standup'), 'Platform’s own standup');
  for (const elsewhere of ['Design crit', 'Company all-hands', 'Dentist']) assert.ok(!has(chips, elsewhere), `${elsewhere} is not Platform’s`);
  await page.getByTestId('calendar-mode-everything').click();
  await page.getByTestId('calendar-source-page:n2').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: /^Design crit/ }).first().waitFor({ state: 'visible', timeout: 5000 });
  chips = await shownTitles(page);
  for (const all of ['Standup', 'Design crit', 'Company all-hands', 'Dentist']) assert.ok(has(chips, all), `everything shows ${all}`);
  const colour = async (id) => page.getByTestId(`calendar-source-${id}`).getAttribute('data-tint');
  assert.equal(tintOf(chips, 'Design crit'), await colour('page:n2'), 'Design’s colour');
  assert.equal(tintOf(chips, 'Company all-hands'), await colour('page:company'), 'Company’s colour');
  assert.equal(tintOf(chips, 'Dentist'), await colour('mine'), 'the member’s own colour');
  assert.equal(tintOf(chips, 'Standup'), await colour('page:n1'), 'Platform’s colour');
  assert.equal(new Set([await colour('page:n1'), await colour('page:n2'), await colour('page:company'), await colour('mine')]).size, 4, 'four colours for four calendars');
  await fitsAndReads(page, 'everything');
  await page.getByTestId('calendar-source-page:n2').click();
  assert.equal(await page.getByTestId('calendar-source-page:n2').getAttribute('aria-pressed'), 'false');
  chips = await shownTitles(page);
  assert.ok(!has(chips, 'Design crit') && has(chips, 'Company all-hands'), 'hiding Design hides only Design');
}

async function choosingWhichCalendarRunsToTheEnd({ page, url, viewport }) {
  await home(page, url, viewport);
  await page.getByTestId('calendar-guide-tile-which').click();
  await onPage(page, 'which.mode', 'Step 1 of 1');
  await choose(page, 'some');
  await onPage(page, 'which.sources', 'Step 2 of 2');
  await page.getByTestId('calendar-guide-source-page:n2').click();
  await page.getByTestId('calendar-guide-next').click();
  await page.getByTestId('calendar-guide-done').waitFor({ state: 'visible' });
  assert.equal(await page.getByTestId('calendar-mode-everything').getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: /^Company all-hands/ }).first().waitFor({ state: 'visible', timeout: 5000 });
  const chips = await shownTitles(page);
  assert.ok(has(chips, 'Company all-hands') && !has(chips, 'Design crit'), 'the chosen calendars, not Design');
  await page.getByTestId('calendar-guide-tile-which').click();
  await choose(page, 'context');
  await page.getByTestId('calendar-guide-done').waitFor({ state: 'visible' });
  assert.equal(await page.getByTestId('calendar-mode-context').getAttribute('aria-pressed'), 'true', 'back to Platform alone');
}

async function importingAFileRunsToTheEnd({ page, url, viewport }) {
  await home(page, url, viewport);
  await page.getByTestId('calendar-guide-tile-import').click();
  await choose(page, 'app');
  await onPage(page, 'import.app', 'Step 2 of 3');
  await choose(page, 'ready');
  await onPage(page, 'import.file', 'Step 3 of 3');
  await fitsAndReads(page, 'choosing a file');
  await page.getByTestId('calendar-guide-file').setInputFiles({ name: 'swim.ics', mimeType: 'text/calendar', buffer: Buffer.from(ICS) });
  await page.getByTestId('ics-import-review').waitFor({ state: 'visible' });
  assert.match(await page.getByTestId('ics-import-count').textContent(), /^1 event to add/);
  await page.getByTestId('ics-import-confirm').click();
  await page.getByTestId('ics-import-review').waitFor({ state: 'hidden', timeout: 10000 });
  const keys = await page.evaluate(() => window.__calendarKeys());
  const swim = keys.filter((k) => k.includes('cal/private/'));
  const titles = await page.evaluate((ks) => ks.map((k) => window.__calendarEvent(k).title), swim);
  assert.ok(titles.includes('Swimming'), `the file’s event is saved as the member’s own: ${titles}`);
}

const PLACES = {
  self: { scenario: 'calendar-install-page', wider: false, expect: { SelfOnly: 'alice' } },
  node: { scenario: 'calendar-install-page', wider: true, expect: { Node: 'n-1' } },
  workspace: { scenario: 'calendar-install-page', wider: true, expect: 'Workspace' },
  group_chat: { scenario: 'calendar-install-group', wider: false, expect: { GroupChat: { group_id: 'g-design', members: ['alice', 'bob', 'carol'] } } },
  peer_chat: { scenario: 'calendar-install-peer', wider: false, expect: { PeerChat: { members: ['alice', 'bob'] } } },
};

function addedAt(choice) {
  const { scenario, wider, expect } = PLACES[choice];
  return async ({ page, url, viewport }) => {
    await page.setViewportSize(viewport);
    await page.goto(url(scenario));
    await page.getByTestId('apps-tab-workspace').click();
    await page.getByTestId('apps-listing-card').click();
    await page.getByTestId('apps-detail-install').click();
    await page.getByTestId('apps-scope-picker').waitFor({ state: 'visible' });
    if (wider) await page.getByTestId('apps-scope-wider').click();
    await page.getByTestId(`apps-scope-${choice}`).check();
    await page.getByTestId('apps-scope-continue').click();
    await page.getByTestId('apps-consent').waitFor({ state: 'visible' });
    await page.mouse.move(10, 10);
    await page.mouse.move(20, 20);
    const install = page.getByTestId('apps-consent-install');
    await page.waitForFunction(() => !document.querySelector('[data-testid="apps-consent-install"]')?.disabled, undefined, { timeout: 5000 });
    await install.click();
    await page.getByTestId('apps-install-done').waitFor({ state: 'visible', timeout: 10000 });
    assert.deepEqual(await page.evaluate(() => window.__installs()), [expect], `installed at ${choice}`);
  };
}

/** Opened from a chat, that chat is offered first and already chosen; on a page, it is not offered. */
async function aChatIsOfferedOnlyFromAChat({ page, url, viewport }) {
  await page.setViewportSize(viewport);
  for (const [scenario, offered] of [['calendar-install-group', 'group_chat'], ['calendar-install-peer', 'peer_chat'], ['calendar-install-page', null]]) {
    await page.goto(url(scenario));
    await page.getByTestId('apps-tab-workspace').click();
    await page.getByTestId('apps-listing-card').click();
    await page.getByTestId('apps-detail-install').click();
    const first = await page.getByTestId('apps-scope-picker').locator('input[type="radio"]').first().getAttribute('data-testid');
    assert.equal(first, offered === null ? 'apps-scope-self' : `apps-scope-${offered}`, `${scenario}: the first place offered`);
    if (offered !== null) assert.ok(await page.getByTestId(`apps-scope-${offered}`).isChecked(), `${scenario}: the chat is already chosen`);
    for (const chat of ['group_chat', 'peer_chat'].filter((c) => c !== offered)) assert.equal(await page.getByTestId(`apps-scope-${chat}`).count(), 0, `${scenario}: ${chat} is not offered`);
  }
}

export const CALENDAR_SHOWING_CHECKS = {
  contextShowsItsOwnAndEverythingShowsAll, choosingWhichCalendarRunsToTheEnd, importingAFileRunsToTheEnd, aChatIsOfferedOnlyFromAChat,
  addedForTheMember: addedAt('self'), addedToAPage: addedAt('node'), addedToTheWorkspace: addedAt('workspace'), addedToAGroupChat: addedAt('group_chat'), addedToAChat: addedAt('peer_chat'),
};

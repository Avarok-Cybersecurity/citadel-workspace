import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { choose, fitsAndReads, onPage, settled, shownTitles } from './calendar-home-probe.mjs';

/**
 * The Calendar in a chat, in a real engine (scenarios-calendar-chat.jsx). Opened in the design
 * chat it shows the chat's events; the guide adds one for everyone in the chat into the chat's own
 * store, and one just for the member into theirs; bob, opening the same chat, sees the chat's and
 * not alice's private one. The everything view reads alice's other chat through that chat's own
 * install, one binding at a time. A chat without a Calendar offers to add it, and adding it in the
 * marketplace opens it. The direct chat's header carries the way in, and it fits on a phone.
 */
const PANE = 'chat-calendar-pane';
const has = (chips, title) => chips.some((c) => c.label.startsWith(title));

async function chat(page, url, viewport, scenario = 'calendar-chat') {
  await page.setViewportSize(viewport);
  await page.goto(url(scenario));
  await page.getByTestId('calendar-tab').waitFor({ state: 'visible', timeout: 10000 });
  if (await page.getByTestId('calendar-guide').getAttribute('data-minimised') === 'true') await page.getByTestId('calendar-guide-minimise').click();
  await page.getByTestId('calendar-guide-tiles').waitFor({ state: 'visible' });
  await settled(page);
}

async function add(page, title, who) {
  await page.getByTestId('calendar-guide-tile-add').click();
  await onPage(page, 'add.title', 'Step 1 of 6');
  await page.getByTestId('calendar-guide-field').fill(title);
  await page.getByTestId('calendar-guide-next').click();
  await choose(page, 'tomorrow');
  await choose(page, 'afternoon');
  await choose(page, '60');
  await onPage(page, 'add.who', 'Step 5 of 6');
  await choose(page, who);
  await onPage(page, 'add.confirm', 'Step 6 of 6');
  const summary = await page.getByTestId('calendar-guide-summary').textContent();
  await page.getByTestId('calendar-guide-confirm').click();
  await page.getByTestId('calendar-guide-done').waitFor({ state: 'visible' });
  return summary;
}

const savedTitles = (page, where) => page.evaluate((w) => window.__calendarKeys().filter((k) => k.includes(w)).map((k) => window.__calendarEvent(k).title), where);

async function addsForTheChatAndEachMemberSeesIt({ page, url, viewport }) {
  await chat(page, url, viewport);
  assert.ok(has(await shownTitles(page), 'Sprint planning'), 'the chat’s own planning');
  assert.match(await page.getByTestId('calendar-guide-tile-add').textContent() ?? '', /Add an event/);
  await fitsAndReads(page, 'the chat’s calendar', PANE);
  assert.match(await add(page, 'Design review', 'everyone'), /, for everyone in this chat\.$/);
  assert.deepEqual(await savedTitles(page, 'design#scope|cal/event/'), ['Sprint planning', 'Design review'], 'kept in the chat’s own store');
  await page.getByRole('button', { name: /^Design review/ }).first().waitFor({ state: 'visible', timeout: 5000 });
  assert.match(await add(page, 'Dentist', 'me'), /, just for you\.$/);
  assert.deepEqual(await savedTitles(page, 'design#user:alice|cal/private/'), ['Dentist'], 'alice’s own, in the chat’s install');
  await page.getByRole('button', { name: /^Dentist/ }).first().waitFor({ state: 'visible', timeout: 5000 });
  await page.getByTestId('harness-as-bob').click();
  await page.getByTestId('calendar-tab').waitFor({ state: 'visible', timeout: 10000 });
  await page.getByRole('button', { name: /^Design review/ }).first().waitFor({ state: 'visible', timeout: 5000 });
  const bobs = await shownTitles(page);
  assert.ok(has(bobs, 'Sprint planning') && has(bobs, 'Design review'), 'bob sees what alice put in the chat');
  assert.ok(!has(bobs, 'Dentist'), 'and not what she kept for herself');
}

async function everythingReadsTheOtherChatThroughItsInstall({ page, url, viewport }) {
  await chat(page, url, viewport);
  assert.equal(await page.getByTestId('calendar-mode-context').getAttribute('aria-pressed'), 'true', 'opens on the chat');
  assert.ok(!has(await shownTitles(page), 'Lunch with carol'), 'another chat’s event is not this chat’s');
  await page.getByTestId('calendar-mode-everything').click();
  await page.getByTestId('calendar-source-peer:carol').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: /^Lunch with carol/ }).first().waitFor({ state: 'visible', timeout: 5000 });
  const chips = await shownTitles(page);
  const tint = (title) => chips.find((c) => c.label.startsWith(title))?.tint;
  assert.equal(tint('Lunch with carol'), await page.getByTestId('calendar-source-peer:carol').getAttribute('data-tint'), 'in that chat’s colour');
  assert.notEqual(tint('Lunch with carol'), tint('Sprint planning'), 'not this chat’s colour');
  await page.waitForFunction(() => window.__bindings().open === 1);
  assert.deepEqual(await page.evaluate(() => window.__bindings()), { open: 1, most: 2 }, 'the other chat was bound for its read and let go');
  await fitsAndReads(page, 'everything, from a chat', PANE);
}

async function aChatWithoutOneOffersToAddIt({ page, url, viewport }) {
  await page.setViewportSize(viewport);
  await page.goto(url('calendar-chat-absent'));
  const absent = page.getByTestId('chat-calendar-absent');
  await absent.waitFor({ state: 'visible', timeout: 10000 });
  assert.match(await absent.textContent() ?? '', /This chat does not have a Calendar yet\./);
  const scan = await new AxeBuilder({ page }).include('[data-testid="chat-calendar-absent"]').analyze();
  assert.deepEqual(scan.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id), [], 'axe');
  const addIt = page.getByRole('button', { name: 'Add the Calendar to this chat' });
  const box = await addIt.boundingBox();
  assert.ok(box !== null && box.height >= 44, `a target a finger can hit: ${box?.height}`);
  // One press adds it for the whole chat: no marketplace, no scope to pick, no capability to agree to.
  await addIt.click();
  await page.getByTestId(PANE).waitFor({ state: 'visible', timeout: 10000 });
  assert.equal(await page.getByRole('dialog').count(), 0, 'no marketplace opened');
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'chat-calendar-added', 'focus moves to the Calendar just added, not the page');
  const right = await page.getByTestId(PANE).evaluate((el) => Math.max(...[el, ...el.querySelectorAll('*')].map((e) => e.getBoundingClientRect().right)));
  assert.ok(right <= viewport.width + 0.5, `the Calendar fits the screen: its right edge is at ${right} of ${viewport.width}`);
  assert.deepEqual(await page.evaluate(() => window.__installs()), [{ GroupChat: { group_id: 'g-design', members: ['alice', 'bob', 'carol'] } }]);
  await page.getByTestId('calendar-tab').waitFor({ state: 'visible' });
}

async function theHeaderCarriesTheWayIn({ page, url, viewport }) {
  await page.setViewportSize(viewport);
  await page.goto(url('calendar-chat-header'));
  // A phone's header keeps the calls and folds the rest into one menu (ChatHeaderActions.tsx).
  if (viewport.width < 768) await page.getByTestId('chat-more-actions').click();
  const open = page.getByTestId('chat-calendar-button');
  await open.waitFor({ state: 'visible' });
  assert.equal(await open.getAttribute('aria-label'), 'Calendar for file_alice_1794760367429');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `the header scrolls sideways by ${overflow}px`);
  const boxes = await page.locator('[data-testid="chat-calendar-button"], [data-testid="chat-files-button"], [data-testid="chat-settings-button"]').evaluateAll((ns) => ns.map((n) => n.getBoundingClientRect().toJSON()));
  assert.equal(boxes.length, 3);
  // Both axes: on a phone the actions are rows of one menu, side by side only in x.
  const across = (r, q, lo, hi) => Math.min(r[hi], q[hi]) - Math.max(r[lo], q[lo]);
  boxes.forEach((r, i) => boxes.slice(i + 1).forEach((q) => assert.ok(across(r, q, 'left', 'right') <= 1 || across(r, q, 'top', 'bottom') <= 1, 'header actions drawn over each other')));
  assert.ok(boxes.every((r) => r.right <= viewport.width && r.left >= 0), 'every action on screen');
  const scan = await new AxeBuilder({ page }).analyze();
  assert.deepEqual(scan.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id), [], 'axe');
  await open.click();
  const dialog = page.getByTestId('chat-calendar');
  await dialog.waitFor({ state: 'visible' });
  assert.equal(await page.getByRole('dialog').getByRole('heading').first().textContent(), 'Calendar · file_alice_1794760367429');
}

/** Whoever added the chat's Calendar may take it out, saying everyone loses it; another member is not offered it. */
async function whoAddedItMayRemoveIt({ page, url, viewport }) {
  await chat(page, url, viewport);
  const start = page.getByTestId('chat-calendar-remove-start');
  const box = await start.boundingBox();
  assert.ok(box !== null && box.height >= 44 && box.x + box.width <= viewport.width + 0.5, `a reachable control: ${JSON.stringify(box)}`);
  await start.click();
  assert.match(await page.getByTestId('chat-calendar-remove').textContent() ?? '', /Everyone in this chat loses its Calendar/);
  assert.ok(await page.getByTestId('apps-uninstall-go').isDisabled(), 'no default for the chat’s saved events');
  await page.getByTestId('apps-uninstall-keep').check();
  await page.getByTestId('apps-uninstall-go').click();
  await page.getByTestId('chat-calendar-absent').waitFor({ state: 'visible', timeout: 10000 });
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('data-testid')), 'chat-calendar-removed', 'focus lands on the offer to add it again');
  assert.deepEqual(await page.evaluate(() => window.__installs()), [{ PeerChat: { members: ['alice', 'carol'] } }], 'only this chat’s Calendar went');
  await chat(page, url, viewport);
  await page.getByTestId('harness-as-bob').click();
  await page.getByTestId('calendar-tab').waitFor({ state: 'visible', timeout: 10000 });
  assert.equal(await page.getByTestId('chat-calendar-remove').count(), 0, 'bob did not add it, so he is not offered to remove it');
}

export const CALENDAR_CHAT_CHECKS = {
  addsForTheChatAndEachMemberSeesIt: addsForTheChatAndEachMemberSeesIt,
  everythingReadsTheOtherChatThroughItsInstall: everythingReadsTheOtherChatThroughItsInstall,
  aChatWithoutOneOffersToAddIt: aChatWithoutOneOffersToAddIt,
  theHeaderCarriesTheWayIn: theHeaderCarriesTheWayIn,
  whoAddedItMayRemoveIt: whoAddedItMayRemoveIt,
};

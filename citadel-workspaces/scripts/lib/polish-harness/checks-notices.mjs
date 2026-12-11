/**
 * The shelf above the page (scenarios-notices.jsx), measured in a real engine: it fits the phone,
 * its targets are 44px, it never covers the composer, and each rule holds in the page as it does in
 * the unit tests -- asked once, from the click, in one window, and no button that cannot work.
 */
import { strict as assert } from 'node:assert';
import AxeBuilder from '@axe-core/playwright';
import { fitProblems, smallTargets } from './mobile-fit-probe.mjs';
import { settled } from './checks-controls.mjs';

const SHELF = '[data-testid="notice-shelf"]';
const TURN_ON = { name: 'Turn on notifications' };
const composer = (page) => page.getByTestId('chat-composer').getByRole('textbox').first();

/** 16px type in fields is asked of touch screens only: it is there for iOS, which zooms in on less. */
const fit = async (page) => page.evaluate(fitProblems, (await page.evaluate(() => matchMedia('(pointer: coarse)').matches)) ? 16 : 0);

async function open(page, url, scenario) {
  await page.goto(url(scenario));
  await page.getByTestId('app-shell').waitFor({ state: 'visible' });
  await composer(page).waitFor({ state: 'visible' });
}
const card = (page, testid) => page.getByTestId(testid).first().waitFor({ state: 'visible', timeout: 8000 });

async function fitsAboveTheComposer(page, viewport) {
  await settled(page);
  assert.deepEqual(await fit(page), []);
  assert.deepEqual(await page.evaluate(smallTargets, [SHELF, 44]), []);
  const shelf = await page.locator(`${SHELF} > [role=region]`).boundingBox();
  const field = await composer(page).boundingBox();
  assert.ok(field.y >= shelf.y + shelf.height, `the shelf ends at ${shelf.y + shelf.height}, under the composer's top ${field.y}`);
  assert.ok(field.y + field.height <= viewport.height + 1, `the composer ends at ${field.y + field.height} of ${viewport.height}`);
  assert.ok(shelf.height <= viewport.height * 0.45 + 1, `the shelf takes ${shelf.height} of ${viewport.height}`);
  const onTop = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-testid="notice-shelf"]') === null, { x: field.x + field.width / 2, y: field.y + field.height / 2 });
  assert.ok(onTop, 'the shelf is drawn over the composer');
  assert.ok(await page.evaluate((s) => !document.querySelector(s).contains(document.activeElement), SHELF), 'the shelf took the focus');
  const axe = await new AxeBuilder({ page }).include(SHELF).analyze();
  assert.deepEqual(axe.violations.map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 120)}`), []);
}

const fits = (scenario, testid) => async ({ page, url, viewport }) => {
  await open(page, url, scenario);
  await card(page, testid);
  await fitsAboveTheComposer(page, viewport);
};

async function theQuestionIsAskedOnceFromTheClick({ page, url }) {
  await open(page, url, 'notices-ask');
  await card(page, 'notification-ask');
  assert.deepEqual(await page.evaluate(() => window.__asked), [], 'the browser was asked without a click');
  await page.getByTestId('notification-ask').getByRole('button', TURN_ON).click();
  await page.getByTestId('notification-ask').waitFor({ state: 'detached' });
  assert.deepEqual(await page.evaluate(() => window.__asked), [true], 'asked once, while the click was still the person’s');
  await page.reload();
  await composer(page).waitFor({ state: 'visible' });
}

/** The page takes the whole height back, and its content starts under the header again. */
async function notNowGivesThePageItsRoomBack({ page, url }) {
  await open(page, url, 'notices-none');
  const content = async () => { await settled(page); return page.locator('#main-content > *').first().boundingBox(); };
  const before = await content();
  await open(page, url, 'notices-ask');
  await card(page, 'notification-ask');
  const shelf = await page.locator(`${SHELF} > [role=region]`).boundingBox();
  assert.equal((await content()).y, shelf.y + shelf.height, 'the page does not start where the shelf ends');
  await page.getByRole('button', { name: 'Not now' }).click();
  await page.getByTestId('notification-ask').waitFor({ state: 'detached' });
  assert.deepEqual(await content(), before);
}

async function noDeadButton({ page, url }) {
  for (const [scenario, show] of [['notices-blocked', 'blocked'], ['notices-iphone-tab', 'home-screen']]) {
    // Every device here must see the iPhone tab's case, so its user agent is the page's word for it.
    if (show === 'home-screen') await page.addInitScript(() => Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1' }));
    await open(page, url, scenario);
    await card(page, 'notification-ask');
    const ask = page.getByTestId('notification-ask');
    assert.equal(await ask.getAttribute('data-show'), show);
    assert.equal(await ask.getByRole('button', TURN_ON).count(), 0, `${scenario} offers a button the browser ignores`);
    assert.ok((await ask.locator('ol > li').count()) >= 3, `${scenario} does not say what to do`);
  }
}

/** Two windows of one browser: the question is in one, and answered there it is answered in both. */
async function oneWindowAsksForAll({ page, url }) {
  await open(page, url, 'notices-ask');
  await card(page, 'notification-ask');
  const second = await page.context().newPage();
  try {
    await open(second, url, 'notices-ask');
    await second.waitForTimeout(500);
    assert.equal(await second.getByTestId('notification-ask').count(), 0, 'two windows ask at once');
    await page.getByRole('button', { name: 'Not now' }).click();
    await page.getByTestId('notification-ask').waitFor({ state: 'detached' });
    await second.waitForTimeout(500);
    assert.equal(await second.getByTestId('notification-ask').count(), 0, 'answered in one window, asked again in the other');
  } finally { await second.close(); }
  // And a window opened later reads the answer back.
  await open(page, url, 'notices-ask&stored');
  await page.waitForTimeout(500);
  assert.equal(await page.getByTestId('notification-ask').count(), 0, 'asked again after "Not now"');
}

async function severalInvitationsTakeTheRoomOfOne({ page, url, viewport }) {
  await open(page, url, 'notices-invites');
  await card(page, 'group-invite-card');
  assert.equal(await page.getByTestId('group-invite-card').count(), 1);
  await page.getByRole('button', { name: '4 more invitations' }).click();
  assert.equal(await page.getByTestId('group-invite-card').count(), 5);
  await page.getByTestId('group-invite-card').last().scrollIntoViewIfNeeded();
  await page.getByTestId('more-invites').scrollIntoViewIfNeeded();
  await page.getByTestId('more-invites').blur();
  await settled(page);
  await fitsAboveTheComposer(page, viewport);
}

/** On a touch screen the shelf gives its room to the conversation while someone types; a mouse and keyboard lose nothing. */
async function theShelfStepsAsideForTheKeyboard({ page, url }) {
  await open(page, url, 'notices-invite');
  await card(page, 'group-invite-card');
  const touch = await page.evaluate(() => matchMedia('(pointer: coarse)').matches);
  await composer(page).focus();
  await page.waitForTimeout(100);
  assert.equal(await page.getByTestId('group-invite-card').isVisible(), !touch);
  await composer(page).blur();
  await page.waitForTimeout(100);
  assert.ok(await page.getByTestId('group-invite-card').isVisible());
}

async function theBellHoldsBoth({ page, url }) {
  await open(page, url, 'notices-both');
  await card(page, 'group-invite-card');
  await page.getByTestId('notification-bell').click();
  const panel = page.getByRole('dialog', { name: 'Notifications' });
  await panel.waitFor({ state: 'visible' });
  await settled(page);
  assert.equal(await panel.getByRole('button', TURN_ON).count(), 1);
  assert.equal(await panel.getByTestId('bell-invite-accept').count(), 1);
  assert.deepEqual(await fit(page), []);
  for (const button of [panel.getByRole('button', TURN_ON), panel.getByTestId('bell-invite-accept'), panel.getByTestId('bell-invite-decline')]) {
    const box = await button.boundingBox();
    assert.ok(box.height >= 44 && box.width >= 44, `a bell button is ${box.width}x${box.height}`);
  }
}

/** The count sits on the bell, and the whole of it inside the bar: hung off the button's corner it ran over the screen's top edge. */
async function theBellsCountIsInsideTheBar({ page, url }) {
  await open(page, url, 'notices-invites');
  const badge = page.getByTestId('notification-badge');
  await badge.waitFor({ state: 'visible' });
  await settled(page);
  const box = await badge.boundingBox();
  const bar = await badge.evaluate((el) => el.closest('header').getBoundingClientRect().toJSON());
  const gaps = { top: box.y - bar.top, bottom: bar.bottom - (box.y + box.height), right: bar.right - (box.x + box.width) };
  assert.ok(Object.values(gaps).every((gap) => gap >= 2), `the count is not clear of the bar's edges: ${JSON.stringify(gaps)}`);
}

/** Where the invitations section's heading and cards start and end, against the sections around it. */
async function theInvitationsLineUpInTheSidebar({ page, url, viewport }) {
  await open(page, url, 'notices-invite');
  if (viewport.width < 768) await page.getByRole('button', { name: /sidebar|menu/i }).first().click();
  const row = page.getByTestId('group-invite-row');
  await row.waitFor({ state: 'visible' });
  await settled(page);
  const lefts = await page.evaluate(() => Object.fromEntries(['Spaces', 'Members', 'Invitations'].map((word) => {
    const label = [...document.querySelectorAll('[data-sidebar="group-label"]')].find((el) => el.textContent.trim() === word);
    if (label === undefined) throw new Error(`no ${word} heading in the sidebar`);
    const text = document.createRange();
    text.selectNodeContents(label);
    return [word, text.getBoundingClientRect().left];
  })));
  const card = await row.boundingBox();
  const group = await row.evaluate((el) => el.closest('[data-sidebar="group"]').getBoundingClientRect().toJSON());
  for (const [what, left] of Object.entries(lefts)) assert.ok(Math.abs(left - lefts.Members) <= 1, `the ${what} heading starts at ${left}, the other headings at ${lefts.Members}`);
  // The rows of every section start at its edge, under a heading inset from it (SectionHeading): the card is a row.
  const home = await page.getByTestId('sidebar-home').boundingBox();
  assert.ok(home !== null, 'no Home row in the sidebar to line the card up with');
  assert.ok(Math.abs(card.x - home.x) <= 1, `the card starts at ${card.x}, the rows above it at ${home.x}`);
  assert.ok(Math.abs((group.right - (card.x + card.width)) - (card.x - group.left)) <= 1, 'the card is not inset alike on both sides');
}

export const NOTICE_CHECKS = {
  'the question fits above the composer': fits('notices-ask', 'notification-ask'),
  'the reminder fits': fits('notices-reminder', 'notification-ask'),
  'the unblocking steps fit': fits('notices-blocked', 'notification-ask'),
  'an invitation fits': fits('notices-invite', 'group-invite-card'),
  'an unnamed invitation fits': fits('notices-invite-unnamed', 'group-invite-card'),
  'an invitation being answered fits': fits('notices-invite-joining', 'group-invite-card'),
  'an invitation that failed fits': fits('notices-invite-failed', 'invite-card-failed'),
  'an invitation and the question fit together': fits('notices-both', 'notification-ask'),
  'several invitations take the room of one': severalInvitationsTakeTheRoomOfOne,
  'the browser is asked once, from the click': theQuestionIsAskedOnceFromTheClick,
  '"Not now" gives the page its room back': notNowGivesThePageItsRoomBack,
  'one window asks, for every window': oneWindowAsksForAll,
  'the shelf steps aside for the keyboard': theShelfStepsAsideForTheKeyboard,
  'the bell holds both': theBellHoldsBoth,
  'the bell’s count is inside the bar': theBellsCountIsInsideTheBar,
  'the invitations line up in the sidebar': theInvitationsLineUpInTheSidebar,
  // Last: it changes the page's user agent for good.
  'no button where the browser cannot be asked': noDeadButton,
};

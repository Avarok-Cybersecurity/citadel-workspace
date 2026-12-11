import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';
import { assertGroupBesideTheName, barIsMeasured, measureBar } from './checks-avatar-group.mjs';

/**
 * The node's name is never spent on its tabs. By bounding box against its siblings, for a short name
 * and a long one three levels down, on Page, Chat and Calendar, with and without a document asking
 * for the tabs in the bar: the name keeps a width a person can read, and the name, the member
 * group, the tabs and the actions cover nothing of each other.
 *
 * On a phone the bar never has room for the tabs: they stand on their own row right under it. On a
 * desktop it has, and they move up as before.
 *
 * With the keyboard open the chat still ends on the keyboard, with room for its messages: the extra
 * row comes out of the conversation, not off the bottom of the screen.
 */

/** NAME_READABLE_PX (top-bar-room.ts), stated here so the rule and its check cannot drift together. */
const MIN_NAME_PX = 40;
/** What a phone's name keeps beside the member count and the bar's actions, by width, at this harness's 16px root; it kept 45px at 390. */
const PHONE_NAME_PX = { 360: 95, 390: 125 };
const MIN_LOG_PX = 60;
const PHONE_PX = 600;
/** Where the bar has room for any of these rooms' tabs, with the sidebar open. */
const ROOMY_PX = 1920;
const KEYBOARD = { height: 340, pan: 300 };
const ROOMS = ['short', 'deep'];
const TABS = ['page', 'chat', 'calendar'];
const r = Math.round;
const overlap = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
const at = (b) => `[${r(b.left)}..${r(b.right)}, ${r(b.top)}..${r(b.bottom)}]`;

const tabRow = () => {
  const row = document.querySelector('[data-testid="node-tab-row"]');
  const b = row.getBoundingClientRect();
  return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, inHeader: row.dataset.inHeader === 'true' };
};

function assertNothingCovers(m, tabs, where) {
  const kept = Math.min(m.nameNatural, MIN_NAME_PX);
  assert.ok(m.name.width >= kept - 0.5, `${where}: the name is ${r(m.name.width)}px wide, under ${kept}px`);
  const parts = { trail: m.nav, name: m.name, tabs, actions: m.actions, ...(m.group === null ? {} : { group: m.group }) };
  const names = Object.keys(parts);
  for (const [i, a] of names.entries()) {
    for (const b of names.slice(i + 1)) {
      if (a === 'trail' && b === 'name') continue;
      assert.ok(!overlap(parts[a], parts[b]), `${where}: the ${a} ${at(parts[a])} and the ${b} ${at(parts[b])} cover each other`);
    }
  }
  assert.ok(m.name.right <= m.nav.right + 0.5, `${where}: the name leaves its trail`);
}

const open = async (page, url, room, tab, beside) => {
  await page.goto(`${url('node-bar')}&room=${room}&tab=${tab}&beside=${beside ? 1 : 0}`);
  await barIsMeasured(page);
};

const theNameKeepsItsRoom = (room) => async ({ page, url, viewport }) => {
  for (const tab of TABS) {
    for (const beside of [false, true]) {
      const where = `${room} name, ${tab}${beside ? ', a document beside' : ''}, ${viewport.width}px`;
      await open(page, url, room, tab, beside);
      // The chat reports for itself that no document is beside it, so only the other tabs ask.
      const asks = beside && tab !== 'chat';
      const movesUp = asks && viewport.width >= ROOMY_PX;
      // The row says how wide it is a frame after the bar is measured, and moves then.
      if (movesUp) await page.locator('[data-testid="node-tab-row"][data-in-header="true"]').waitFor({ timeout: 3000 }).catch(() => assert.fail(`${where}: the bar has room for the tabs, and they did not move up`));
      const m = await page.evaluate(measureBar);
      const tabs = await page.evaluate(tabRow);
      assertGroupBesideTheName(m, where);
      assertNothingCovers(m, tabs, where);
      if (viewport.width < PHONE_PX) {
        const kept = Math.min(m.nameNatural, PHONE_NAME_PX[viewport.width]);
        assert.ok(m.name.width >= kept - 0.5, `${where}: on a phone the name is ${r(m.name.width)}px wide, under ${kept}px`);
        assert.ok(m.group !== null, `${where}: on a phone the member count is not shown`);
      }
      // One row at every width: a second one comes off the conversation, or off a phone's open document.
      const parts = [m.trail, m.actions, ...(m.slot === null ? [] : [m.slot])];
      assert.ok(Math.max(...parts.map((p) => p.top)) < Math.min(...parts.map((p) => p.bottom)), `${where}: the bar wraps to a second row (${r(m.bar.height)}px tall)`);
      if (viewport.width < PHONE_PX || !asks) {
        assert.ok(!tabs.inHeader && Math.abs(tabs.top - m.bar.bottom) <= 1, `${where}: the tabs are not on their own row under the bar (${at(tabs)}, bar ${at(m.bar)})`);
      }
    }
  }
};

const rect = (page, testid) => page.getByTestId(testid).first().evaluate((el) => el.getBoundingClientRect().toJSON());
const frames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

/** As on iOS: the visual viewport shrinks and pans; the layout viewport keeps its size (mobile-fit-probe.mjs). Returns what stays visible. */
async function assertComposerOnTheKeyboard(page, where) {
  const composer = page.getByTestId('chat-composer');
  await composer.waitFor({ state: 'visible' });
  const inner = await page.evaluate(() => window.innerHeight);
  await composer.locator('textarea').focus();
  await page.evaluate(([h, top]) => window.__keyboard(h, top), [inner - KEYBOARD.height, KEYBOARD.pan]);
  await frames(page);
  const visible = { top: KEYBOARD.pan, bottom: KEYBOARD.pan + inner - KEYBOARD.height };
  const box = await rect(page, 'chat-composer');
  assert.ok(Math.abs(box.bottom - visible.bottom) <= 1, `${where}: the composer ends at ${r(box.bottom)}, not on the keyboard at ${visible.bottom}`);
  const log = await page.locator('[data-testid$="-chat-view"]').first().evaluate((el) => el.getBoundingClientRect().height);
  assert.ok(log >= MIN_LOG_PX, `${where}: the messages keep ${r(log)}px`);
  return visible;
}

async function theComposerSitsOnTheKeyboard({ page, url, viewport }) {
  if (viewport.width >= PHONE_PX) return;
  await open(page, url, 'deep', 'chat', false);
  const where = `${viewport.width}px, keyboard open`;
  const visible = await assertComposerOnTheKeyboard(page, where);
  const m = await page.evaluate(measureBar);
  const tabs = await page.evaluate(tabRow);
  assertNothingCovers(m, tabs, where);
  assert.ok(m.bar.top >= visible.top - 0.5, `${where}: the node's bar is off the top of what is visible`);
}

/** A node whose page is an installed app's is framed apart (AppNodePage), and holds the same chat. */
async function anAppsPageRidesTheKeyboard({ page, url, viewport }) {
  if (viewport.width >= PHONE_PX) return;
  await page.goto(url('node-app-page'));
  await page.getByTestId('node-tab-chat').click();
  const where = `an app's page, ${viewport.width}px, keyboard open`;
  const visible = await assertComposerOnTheKeyboard(page, where);
  // While the message box is typed in, the tab row steps aside (styles/keyboard.css; checks-typing-first holds the rule).
  assert.equal(await page.getByTestId('node-tab-row').evaluateAll((rows) => rows.filter((row) => row.checkVisibility()).length), 0, `${where}: the tab row is still drawn`);
}

/**
 * Every action of the bar is in reach at every width, behind its one "⋯": Edit, Share and
 * Settings are rows of that menu, under the names their buttons had, 44px tall; Settings opens the
 * Settings page and Share its dialog. The bar itself draws only the menu's button, and Cancel and Save while the page is edited.
 */
async function everyActionIsInReach({ page, url, viewport }) {
  for (const editing of [false, true]) {
    const where = `${viewport.width}px${editing ? ', editing' : ''}`;
    await page.goto(`${url('node-bar')}&tab=page&editing=${editing ? 1 : 0}`);
    await barIsMeasured(page);
    const named = (name) => page.getByRole('button', { name, exact: true });
    const inMenu = [...(editing ? [] : ['Edit']), 'Share Technology', 'Settings'];
    const inBar = editing ? ['Cancel', 'Save changes'] : [];
    for (const name of [...inBar, 'More actions']) {
      const b = await named(name).boundingBox();
      assert.ok(b !== null && b.width >= 43.5 && b.height >= 43.5, `${where}: "${name}" is not a 44px button in the bar (${b === null ? 'not drawn' : `${r(b.width)}x${r(b.height)}`})`);
    }
    for (const name of inMenu) assert.equal(await named(name).count(), 0, `${where}: "${name}" is both in the bar and in the menu`);
    await named('More actions').click();
    const items = page.getByRole('menuitem');
    await items.first().waitFor({ state: 'visible' });
    await settled(page);
    // The open tab's own rows follow (theSpaceHasOneMenu, checks-space-chat).
    assert.deepEqual((await items.allInnerTexts()).map((t) => t.trim()).slice(0, inMenu.length), inMenu, `${where}: the menu does not hold the bar's actions`);
    for (const item of await items.all()) {
      const b = await item.boundingBox();
      assert.ok(b.height >= 43.5 && b.x >= 0 && b.x + b.width <= viewport.width + 0.5, `${where}: a menu item is ${r(b.width)}x${r(b.height)} at ${r(b.x)}`);
    }
    // Settings is a page: the row takes the person to it (it was a dialog over the space).
    await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[data-testid="harness-location"]')?.textContent === '/settings/profile', undefined, { timeout: 5000 })
      .catch(async () => assert.fail(`${where}: "Settings" did not open the Settings page; the router is at ${await page.getByTestId('harness-location').textContent()}`));
    await page.getByRole('menu').waitFor({ state: 'detached' });
    // The menu held the page while open: let go, the bar answers a tap again.
    await named('More actions').click();
    await page.getByRole('menuitem', { name: 'Share Technology', exact: true }).click();
    await page.getByRole('dialog').waitFor({ state: 'visible' });
  }
}

/** On a tablet a space's faces gave way to nothing and its name lost its end: "Platform reliabil…". */
async function aTabletShowsTheWholeName({ page, url, viewport }) {
  if (viewport.width < PHONE_PX) return;
  await page.setViewportSize({ width: 768, height: 1024 });
  // The app's own root font (14px); at this harness's 16px the name is wider than the bar.
  await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '14px'; }));
  await page.goto(`${url('space-day')}&tab=chat&node=rel`);
  await barIsMeasured(page);
  const cut = await page.getByTestId('breadcrumb-current').evaluate((el) => {
    const text = document.createRange();
    text.selectNodeContents(el);
    return text.getBoundingClientRect().width - el.getBoundingClientRect().width;
  });
  assert.ok(cut <= 0, `at 768px the name is ${cut.toFixed(2)}px short of its text, so its end is an ellipsis`);
}

export const NODE_BAR_CHECKS = {
  aTabletShowsTheWholeName,
  everyActionIsInReach,
  ...Object.fromEntries(ROOMS.map((room) => [`theNameKeepsItsRoom:${room}`, theNameKeepsItsRoom(room)])),
  theComposerSitsOnTheKeyboard,
  anAppsPageRidesTheKeyboard,
};

/**
 * A chat's Recent menu, measured in a real browser on the doc-dock harness: open two documents,
 * sign out and back in (a reload: the page's memory is gone, the agent's LocalDB is not), and the
 * one opened last is the menu's first row, reopened by Recent and then that row. The one opened
 * last is the OLDER message's, so the order can only come from what was kept: a list that lost
 * the opens falls back to newest message first and puts the other one on top. Two presses, by
 * pointer on a phone and by keyboard on a desktop. Each row is a 44px target inside the window,
 * axe finds nothing serious in the open menu, and with reduced motion nothing in it moves.
 */
import { AxeBuilder } from '@axe-core/playwright';
import { box, inside, settled } from './measure.mjs';
import { FIRST_DOCUMENT, SECOND_DOCUMENT } from './recent-fixture.js';

const MIN_TARGET = 44;
/** Opened first, then LAST: LAST's message is the older one. */
const EARLIER = FIRST_DOCUMENT;
const LAST = SECOND_DOCUMENT;
const SERIOUS = ['serious', 'critical'];

async function openFromMessage(page, title) {
  await page.getByText(title).first().click();
  await page.getByTestId('page-view').waitFor({ state: 'visible', timeout: 60_000 });
  await settled(page);
  // Where the two take turns (a phone), the conversation is behind its tab: go back to it.
  if (await page.getByTestId('doc-dock').getAttribute('data-dock-view') === 'document') {
    await page.getByTestId('chat-tab-messages').click();
    await settled(page);
  }
}

async function signOutAndIn(page) {
  await page.waitForFunction(() => (window.recentWrites ?? 0) >= 2, undefined, { timeout: 10_000 });
  await page.reload();
  await page.getByText(FIRST_DOCUMENT.title).first().waitFor({ timeout: 30_000 });
}

/** Recent where it is something to press: its own button, or a branch of the "+". On a phone's "+" it is a heading over its rows. */
const PRESSED = '[data-testid="chat-recent"]:is(button, [role="menuitem"])';

async function menuRows(page, viewport, label, check) {
  const menu = page.getByTestId('chat-recent-menu');
  await menu.waitFor({ state: 'visible', timeout: 10_000 });
  await page.getByTestId('chat-recent-item').first().waitFor({ timeout: 10_000 });
  await settled(page);
  const ids = await page.getByTestId('chat-recent-item').evaluateAll((els) => els.map((el) => el.dataset.recentId));
  check(ids[0] === LAST.id && ids[1] === EARLIER.id, `${label}: after signing back in, the document opened last is Recent's first row (${ids.join(', ')})`);
  const said = await page.getByTestId('chat-recent-item').first().innerText();
  check(said.includes(LAST.title) && said.includes('Opened'), `${label}: the first row names it and says it was opened (${said.replace(/\s+/g, ' ')})`);
  const rows = await page.getByTestId('chat-recent-item').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
  check(rows.every((r) => r.height >= MIN_TARGET - 0.5), `${label}: every Recent row is a 44px target (${rows.map((r) => Math.round(r.height)).join(', ')})`);
  check(rows.every((r) => inside(r, { x: 0, y: 0, ...viewport })), `${label}: every Recent row is inside the window`);
  if (await page.locator(PRESSED).count() > 0) {
    const trigger = await box(page.locator(PRESSED));
    check(trigger.width >= MIN_TARGET - 0.5 && trigger.height >= MIN_TARGET - 0.5, `${label}: Recent is a 44px target (${Math.round(trigger.width)}x${Math.round(trigger.height)})`);
  }
  const moving = await page.evaluate(() => document.getAnimations().filter((a) => a.effect?.target?.closest?.('[data-testid="chat-recent-menu"]') && Number(a.effect.getComputedTiming().duration) > 1).length);
  check(moving === 0, `${label}: with reduced motion the menu does not animate (${moving} animation(s))`);
  const { violations } = await new AxeBuilder({ page }).include('[data-testid="chat-recent-menu"]').analyze();
  const serious = violations.filter((v) => SERIOUS.includes(v.impact)).flatMap((v) => v.nodes.map((n) => `${v.id} ${n.target.join(' ')}`));
  check(serious.length === 0, `${label}: axe finds nothing serious or critical in the open menu ${serious.slice(0, 4).join(' | ')}`);
}

/** A wrong document, or none, is a failed check here, not a timeout that stops the run. */
async function reopened(page, label, check, how) {
  const tab = page.locator(`[data-testid="chat-tab-doc-${LAST.id}"][aria-current="page"]`);
  const shown = await tab.waitFor({ timeout: 30_000 }).then(() => page.getByTestId('page-view').waitFor({ state: 'visible', timeout: 60_000 })).then(() => true, () => false);
  check(shown, `${label}: ${how} reopens the document opened last`);
}

/** `open` gives a fresh harness page at `viewport` with reduced motion. */
export async function recentSurvivesSignOut(open, viewport, theme, input, check) {
  const label = `${viewport.width}x${viewport.height} ${theme} Recent (${input})`;
  const { context, page } = await open();
  await openFromMessage(page, EARLIER.title);
  await openFromMessage(page, LAST.title);
  await signOutAndIn(page);
  // After signing back in only "Messages" is open, so its one-tab row is folded and Recent is the last row
  // of the composer's "+" (ComposerAddMenu); with a document open it is at the end of the tab row instead.
  const inPlus = await page.getByTestId('chat-recent').count() === 0;
  if (input === 'keyboard') {
    if (inPlus) {
      await page.getByTestId('composer-add').focus();
      await page.keyboard.press('Enter');
      await page.getByTestId('chat-recent').waitFor({ timeout: 10_000 });
    }
    await page.getByTestId('chat-recent').focus();
    await page.keyboard.press('Enter');
    await menuRows(page, viewport, label, check);
    const focused = await page.evaluate(() => document.activeElement?.dataset?.recentId ?? null);
    check(focused === LAST.id, `${label}: the keyboard lands on the first row (${focused})`);
    await page.keyboard.press('Enter');
    await reopened(page, label, check, 'Enter, Enter');
  } else {
    if (inPlus) await page.getByTestId('composer-add').click();
    // A phone lists Recent in the "+" itself (a branch has no side to open to); elsewhere it is pressed.
    if (await page.locator(PRESSED).count() > 0) await page.locator(PRESSED).click();
    await menuRows(page, viewport, label, check);
    await page.getByTestId('chat-recent-item').first().click();
    await reopened(page, label, check, 'two taps');
  }
  check(page.problems.length === 0, `${label}: no page errors ${page.problems.slice(0, 2).join(' | ')}`);
  await context.close();
}

/**
 * Recently opened and a peer view's live documents, measured (scenarios-recently-opened.jsx): Recent
 * is the switch's first segment and the one pressed; every row is a 44px target inside the screen
 * with its title and chat on one line each (a long title is cut, never wrapped over its neighbour);
 * a row is reached from the keyboard and opens its chat (the address), asking that chat to open
 * that document, by its id; a chat that is gone is said and is not a button; a peer's live
 * documents sit above its files without pushing them off a phone; axe finds nothing serious.
 */
import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { settled } from './checks-controls.mjs';

const MIN_TARGET = 44;
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'];
const show = (b) => `${Math.round(b.x)},${Math.round(b.y)} ${Math.round(b.width)}x${Math.round(b.height)}`;

async function open(page, url, scenario, list) {
  await page.goto(url(scenario));
  await page.getByTestId(list).waitFor({ state: 'visible' });
  await settled(page);
}

async function axeClean(page, selector, label) {
  const { violations } = await new AxeBuilder({ page }).include(selector).withTags(WCAG).analyze();
  const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0]?.target}`);
  assert.deepEqual(serious, [], `axe, ${label}`);
}

/** Each row a 44px target inside the viewport, its two lines one line each. */
async function rowsFit(page, list, viewport) {
  const rows = page.getByTestId(list).getByTestId('opened-row');
  const count = await rows.count();
  assert.ok(count > 0, `${list} drew no rows`);
  for (let i = 0; i < count; i += 1) {
    const row = rows.nth(i);
    const box = await row.boundingBox();
    assert.ok(box.height >= MIN_TARGET && box.x >= -0.5 && box.x + box.width <= viewport.width + 0.5, `${list} row ${i} is ${show(box)}: under ${MIN_TARGET}px or off screen`);
    const lines = await row.evaluate((li) => [...li.querySelectorAll('.truncate')].map((el) => {
      const lineHeight = parseFloat(getComputedStyle(el).lineHeight);
      return { height: el.getBoundingClientRect().height, lineHeight };
    }));
    for (const { height, lineHeight } of lines) assert.ok(height <= lineHeight + 1, `${list} row ${i} wraps a line (${height}px for ${lineHeight}px lines)`);
  }
  return count;
}

/** Tab (WebKit: its every-control key) until the row's button has focus; Enter opens it. */
async function openByKeyboard(page, button) {
  const tab = page.context().browser()?.browserType().name() === 'webkit' ? 'Alt+Tab' : 'Tab';
  for (let i = 0; i < 30 && !(await button.evaluate((el) => el === document.activeElement)); i += 1) await page.keyboard.press(tab);
  assert.ok(await button.evaluate((el) => el === document.activeElement), 'the row is not reached from the keyboard');
  await page.keyboard.press('Enter');
}

const asked = (page) => page.evaluate(() => window.chatOpenAsked.map((r) => `${r.conversationKey} ${r.kind} ${r.id}`));
/** Where the row went, once it has gone (the request is made just before the navigation). */
async function address(page) {
  await page.waitForFunction(() => document.querySelector('[data-testid="address"]')?.textContent !== '/');
  return page.getByTestId('address').textContent();
}

async function recentListsChats({ page, url, viewport }) {
  await open(page, url, 'fm-recent', 'fm-recent');
  const segments = page.getByRole('group', { name: 'Show' }).getByRole('button');
  assert.equal(await segments.first().getAttribute('aria-label'), 'Recently opened', 'Recent is not the first segment');
  assert.equal(await segments.first().getAttribute('aria-pressed'), 'true', 'Recent is not shown as chosen');
  assert.equal(await page.getByRole('button', { name: 'Server Storage' }).getAttribute('aria-pressed'), 'false');
  assert.equal(await rowsFit(page, 'fm-recent', viewport), 5);
  const metas = await page.getByTestId('fm-recent').locator('li span.truncate.text-xs').allTextContents();
  assert.deepEqual(metas.map((m) => m.split(' · ')[0]), ['Ada Lovelace', 'Design reviews for the north depot bridge', 'Scratchpad', 'Grace Hopper', 'A chat that is no longer listed']);
  assert.equal(await page.getByTestId('fm-recent').getByRole('button').count(), 4, 'the row for a chat that is gone is a button');
  await axeClean(page, '[data-testid="fm-recent"]', 'Recently opened');
  await openByKeyboard(page, page.getByRole('button', { name: /^Launch plan for the north depot bridge/ }));
  await page.waitForFunction(() => window.chatOpenAsked.length === 1);
  assert.equal(await address(page), '/workspace?showP2P=true&p2pUser=ada&channel=2');
  assert.deepEqual(await asked(page), ['2 document cdoc-plan']);
}

async function recentNodeOpensItsChatTab({ page, url }) {
  await open(page, url, 'fm-recent', 'fm-recent');
  await page.getByRole('button', { name: /^Site-survey-north-depot\.pdf/ }).click();
  await page.waitForFunction(() => window.chatOpenAsked.length === 1);
  assert.equal(await address(page), '/workspace?nodeId=node-design&tab=chat');
  assert.deepEqual(await asked(page), ['node:chan-design file t-survey']);
}

async function recentEmptySays({ page, url }) {
  await open(page, url, 'fm-recent-empty', 'fm-recent');
  await page.getByTestId('fm-recent-empty').waitFor({ state: 'visible' });
  await axeClean(page, '[data-testid="fm-recent"]', 'Recently opened, empty');
}

async function peerLiveDocsAboveFiles({ page, url, viewport }) {
  await open(page, url, 'fm-peer-live-docs', 'fm-shared-live');
  assert.equal(await rowsFit(page, 'fm-shared-live', viewport), 2);
  const firstFile = page.getByText('budget.xlsx').first();
  await firstFile.waitFor({ state: 'visible' });
  const box = await firstFile.boundingBox();
  assert.ok(box.y + box.height <= viewport.height, `the peer's files are pushed off the screen (${show(box)})`);
  await axeClean(page, '[data-testid="fm-shared-live"]', 'live documents');
  await openByKeyboard(page, page.getByRole('button', { name: /^Meeting minutes/ }));
  await page.waitForFunction(() => window.chatOpenAsked.length === 1);
  assert.equal(await address(page), '/workspace?showP2P=true&p2pUser=ada&channel=2');
  assert.deepEqual(await asked(page), ['2 document cdoc-minutes']);
}

export const RECENTLY_OPENED_CHECKS = {
  recentListsChats,
  recentNodeOpensItsChatTab,
  recentEmptySays,
  peerLiveDocsAboveFiles,
};

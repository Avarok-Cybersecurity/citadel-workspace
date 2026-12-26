/**
 * While someone types on a phone, the conversation comes first (src/styles/keyboard.css, with
 * src/lib/pwa/keyboard-state.ts deciding when). Measured in the real shell, with the visual viewport
 * driven as iOS drives it (mobile-fit-probe.mjs): a keyboard that leaves a phone's upright room, then
 * one that leaves what a phone on its side has.
 *
 * Each check takes `{ page, url }` and throws with what it measured. Real Safari is the other half
 * of the proof: scripts/ios-driver/typing-first*.plan.json (docs/TESTING.md).
 */
import { aChatsMenusOpenByTouch } from './checks-chat-menus.mjs';
import assert from 'node:assert/strict';
import { installDrivenViewport } from './mobile-fit-probe.mjs';

const COMPOSER = '[data-testid="chat-composer"] textarea';
const SEND = '[data-testid="chat-send"]';
/**
 * The newest thing in the conversation: its last message, or, while someone else is typing, the
 * bubble of dots under it (TypingBubble), which is then what the reader needs in view.
 */
const LAST = '[data-testid="message-bubble"], [data-testid="chat-typing-bubble"][data-typing="true"] .typing-bubble-box >> nth=-1';
const DRAFT = 'A draft that must survive';
/** What a keyboard leaves upright, and on its side (Safari on an iPhone SE: 321 and 81 of 547 and 325). */
const UPRIGHT = { keyboard: 340, pan: 300 };
const ON_ITS_SIDE_PX = 96;
const SLIVER_PX = 50;
const frames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
const rect = (page, selector) => page.locator(selector).first().evaluate((el) => el.getBoundingClientRect().toJSON());
/** Drawn at all: display:none takes a row out of the tab order and the accessibility tree with it. */
const drawn = (page, selector) => page.locator(selector).evaluateAll((els) => els.filter((el) => el.checkVisibility()).length);
const state = (page) => page.evaluate(() => ({
  keyboard: document.documentElement.dataset.keyboard ?? 'closed',
  focused: document.activeElement?.tagName === 'TEXTAREA',
  draft: document.querySelector('[data-testid="chat-composer"] textarea')?.value,
}));

async function typing(page, url, scenario) {
  await page.goto(url(scenario));
  await page.locator(COMPOSER).waitFor({ state: 'visible' });
  await page.locator(COMPOSER).fill(DRAFT);
  await page.locator(COMPOSER).focus();
  return page.evaluate(() => window.innerHeight);
}

const inView = (box, view, what) => assert.ok(box.height > 0 && box.top >= view.top - 1 && box.bottom <= view.bottom + 1,
  `${what} (${Math.round(box.top)}..${Math.round(box.bottom)}) is outside what is visible (${view.top}..${view.bottom})`);

/** One conversation through the keyboard opening upright, the room turning tight, and the keyboard closing. */
async function comesFirst(page, url, scenario, { nameRow, away, hasMessages }) {
  const inner = await typing(page, url, scenario);
  const parts = { shell: '[data-testid="app-shell"]', bar: 'header[data-surface="topbar"]', name: nameRow, composer: '[data-testid="chat-composer"]' };
  const measure = async () => Object.fromEntries(await Promise.all(Object.entries(parts).map(async ([k, s]) => [k, await rect(page, s)])));
  const before = await measure();

  await page.evaluate(([h, top]) => window.__keyboard(h, top), [inner - UPRIGHT.keyboard, UPRIGHT.pan]);
  await frames(page);
  const view = { top: UPRIGHT.pan, bottom: UPRIGHT.pan + inner - UPRIGHT.keyboard };
  assert.deepEqual(await state(page), { keyboard: 'open', focused: true, draft: DRAFT }, `${scenario}: typing upright`);
  for (const selector of ['header[data-surface="topbar"]', ...away]) assert.equal(await drawn(page, selector), 0, `${scenario}: ${selector} is still drawn while typing`);
  const name = await rect(page, nameRow);
  inView(name, view, `${scenario}: the row with the chat's name`);
  assert.ok(Math.abs(name.top - view.top) <= 1, `${scenario}: the name row starts at ${name.top}, not at the top of what is visible (${view.top})`);
  assert.ok(name.height <= 48, `${scenario}: the name row is ${name.height}px tall while typing; slim is at most 48`);
  inView(await rect(page, COMPOSER), view, `${scenario}: the message box`);
  inView(await rect(page, SEND), view, `${scenario}: Send`);
  const composer = await rect(page, '[data-testid="chat-composer"]');
  assert.ok(Math.abs(composer.bottom - view.bottom) <= 1, `${scenario}: the message box ends at ${composer.bottom}; the keyboard starts at ${view.bottom}`);
  if (hasMessages) {
    let last = null;
    for (let i = 0; i < 20; i += 1) { last = await rect(page, LAST); if (last.bottom <= composer.top + 1) break; await page.waitForTimeout(50); }
    assert.ok(last.bottom <= composer.top + 1 && last.top >= name.bottom - 1, `${scenario}: the last message (${Math.round(last.top)}..${Math.round(last.bottom)}) is not whole between the name row (${name.bottom}) and the message box (${composer.top})`);
  }

  await page.evaluate(([h, top]) => window.__keyboard(h, top), [ON_ITS_SIDE_PX, UPRIGHT.pan]);
  await frames(page);
  const tight = { top: UPRIGHT.pan, bottom: UPRIGHT.pan + ON_ITS_SIDE_PX };
  assert.deepEqual(await state(page), { keyboard: 'tight', focused: true, draft: DRAFT }, `${scenario}: typing with ${ON_ITS_SIDE_PX}px left`);
  assert.equal(await drawn(page, nameRow), 0, `${scenario}: the name row is still drawn with ${ON_ITS_SIDE_PX}px left`);
  inView(await rect(page, COMPOSER), tight, `${scenario}: the message box, tight`);
  inView(await rect(page, SEND), tight, `${scenario}: Send, tight`);
  const compact = await rect(page, '[data-testid="chat-composer"]');
  assert.ok(compact.height <= 52, `${scenario}: the message box takes ${compact.height}px of ${ON_ITS_SIDE_PX}; one compact row is at most 52`);
  if (hasMessages) {
    const last = await rect(page, LAST);
    const shown = Math.min(last.bottom, compact.top) - Math.max(last.top, tight.top);
    assert.ok(shown >= 20, `${scenario}: ${Math.round(shown)}px of the last message show above the message box; there is room for ${Math.round(compact.top - tight.top)}`);
  }

  // Safari on iOS 27, on its side, leaves 50px: the row gives up its finger height before it is cut off.
  await page.evaluate(([h, top]) => window.__keyboard(h, top), [SLIVER_PX, UPRIGHT.pan]);
  await frames(page);
  const sliver = { top: UPRIGHT.pan, bottom: UPRIGHT.pan + SLIVER_PX };
  inView(await rect(page, COMPOSER), sliver, `${scenario}: the message box with ${SLIVER_PX}px left`);
  inView(await rect(page, SEND), sliver, `${scenario}: Send with ${SLIVER_PX}px left`);
  assert.ok((await rect(page, COMPOSER)).height >= 28, `${scenario}: the message box is under one line of text with ${SLIVER_PX}px left`);

  await page.evaluate(() => window.__keyboard(null, 0));
  await frames(page);
  assert.deepEqual(await state(page), { keyboard: 'closed', focused: true, draft: DRAFT }, `${scenario}: the keyboard closed`);
  const after = await measure();
  const moved = Object.keys(parts).flatMap((k) => ['top', 'left', 'width', 'height'].filter((d) => after[k][d] !== before[k][d]).map((d) => `${k}.${d} ${before[k][d]} -> ${after[k][d]}`));
  assert.deepEqual(moved, [], `${scenario}: closed, every row is back exactly where it was`);
  for (const selector of away) assert.ok(await drawn(page, selector) > 0, `${scenario}: ${selector} did not come back`);
}

export async function aSpaceChatComesFirstWhileTyping({ page, url }) {
  await comesFirst(page, url, 'app-space-chat', { nameRow: '[data-testid="office-header-bar"]', away: ['[data-testid="channel-rules"]', '[data-testid="attach-destination"]'], hasMessages: true });
}

export async function aDirectChatComesFirstWhileTyping({ page, url }) {
  await comesFirst(page, url, 'app-dm', { nameRow: '[data-testid="p2p-chat-header"]', away: ['[data-testid="attach-destination"]'], hasMessages: false });
  // The way back stays in the slim row.
  await page.evaluate(([h, top]) => window.__keyboard(h, top), [504, 300]);
  await frames(page);
  assert.ok(await page.getByTestId('chat-back').isVisible(), 'the way back left the slim row');
  await page.evaluate(() => window.__keyboard(null, 0));
}

/** The rule is for the message box: with the keyboard up for anything else, the page keeps every row. */
export async function anotherFieldKeepsThePage({ page, url }) {
  await typing(page, url, 'app-space-chat');
  await page.locator(COMPOSER).blur();
  await page.evaluate(([h, top]) => window.__keyboard(h, top), [504, 300]);
  await frames(page);
  assert.equal((await state(page)).keyboard, 'open');
  for (const selector of ['header[data-surface="topbar"]', '[data-testid="channel-rules"]', '[data-testid="attach-destination"]']) assert.equal(await drawn(page, selector), 1, `${selector} gave way with the message box not focused`);
  await page.evaluate(() => window.__keyboard(null, 0));
}

/** No finger, no software keyboard: a short window with a mouse keeps every row, whatever it measures. */
export async function aMouseWindowKeepsEveryRow({ page, url }) {
  await page.addInitScript(installDrivenViewport);
  await typing(page, url, 'app-space-chat');
  const before = await rect(page, '[data-testid="office-header-bar"]');
  await page.evaluate(() => window.__keyboard(96, 0));
  await frames(page);
  assert.equal((await state(page)).keyboard, 'closed', 'a window with a mouse was judged to have a keyboard open');
  for (const selector of ['header[data-surface="topbar"]', '[data-testid="channel-rules"]', '[data-testid="attach-destination"]', '[data-testid="office-header-bar"]']) assert.equal(await drawn(page, selector), 1, `${selector} gave way on a desktop`);
  assert.equal((await rect(page, '[data-testid="office-header-bar"]')).height, before.height, 'the name row changed height on a desktop');
  await page.evaluate(() => window.__keyboard(null, 0));
}

export const TYPING_PHONE_CHECKS = { aChatsMenusOpenByTouch, aSpaceChatComesFirstWhileTyping, aDirectChatComesFirstWhileTyping, anotherFieldKeepsThePage };
export const TYPING_MOUSE_CHECKS = { aMouseWindowKeepsEveryRow };

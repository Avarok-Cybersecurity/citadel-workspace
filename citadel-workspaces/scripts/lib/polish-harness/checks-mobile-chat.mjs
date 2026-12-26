/**
 * The phone chat, measured: one-row header, one-line composer, the shell riding the keyboard, and
 * message actions reached by touch without a ⋮ beside every bubble. Each check takes
 * `{ page, url, viewport, touch }` and throws with what it measured.
 */
import assert from 'node:assert/strict';
import { smallTargets } from './mobile-fit-probe.mjs';
import { aReadChatReopensOnItsLastMessage } from './checks-chat-reopened.mjs';

const TAP = 44;
const COMPOSER = '[data-testid="chat-composer"] textarea';
const rect = (page, selector) => page.locator(selector).first().evaluate((el) => el.getBoundingClientRect().toJSON());
/** Menus zoom in (tailwindcss-animate, which reduced motion does not stop): measure once they stand still. */
async function settled(page) {
  for (let i = 0; i < 50; i += 1) {
    if (await page.evaluate(() => document.getAnimations().every((a) => a.playState !== 'running'))) return;
    await page.waitForTimeout(50);
  }
  throw new Error('animations still running after 2.5s');
}
const frames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

export async function theHeaderIsOneRow({ page, url }) {
  await page.goto(url('app-dm'));
  const header = page.getByTestId('p2p-chat-header');
  await header.waitFor({ state: 'visible' });
  const box = await header.boundingBox();
  assert.ok(box.height <= 60, `the header is ${box.height}px tall; one row is at most 60`);
  const name = await header.getByTestId('chat-peer-name').evaluate((el) => ({ full: el.scrollWidth, shown: el.clientWidth }));
  assert.ok(name.full <= name.shown, `"Ada Lovelace" is cut to ${name.shown} of ${name.full}px`);
  const status = await header.getByTestId('chat-status-line').evaluate((el) => el.getBoundingClientRect().height);
  assert.ok(status <= 24, `the status takes ${status}px: more than one line`);
  assert.equal(await page.getByTestId('chat-tab-messages').count(), 0, 'a whole row for the one "Messages" tab');
  // Call, video call and one menu at a desktop (checks-direct-chat); Recent is in the composer's "+".
  assert.equal(await header.getByTestId('chat-recent').count(), 0, 'the Recent menu is a fourth control in the header');
  // No call can be placed here (no agent), so a phone draws the menu alone and the name has the row; the menu says why.
  assert.deepEqual(await header.locator('[data-testid="chat-header-actions"] button').evaluateAll((bs) => bs.map((b) => b.getAttribute('aria-label'))), ['More chat actions'], 'a phone draws call buttons that cannot be used');
  assert.ok(await header.getByTestId('chat-back').isVisible(), 'the way back to the conversation list is in the header');
  assert.deepEqual(await page.evaluate(smallTargets, ['[data-testid="p2p-chat-header"]', TAP]), [], 'header targets a finger can hit');
  await page.getByTestId('chat-more-actions').click();
  await page.getByRole('menu').waitFor({ state: 'visible' });
  await settled(page);
  const rows = await page.getByRole('menuitem').evaluateAll((items) => items.map((i) => [i.textContent.trim(), i.getBoundingClientRect().height]));
  assert.ok(rows.length >= 2, `the menu holds the rest of the actions: ${JSON.stringify(rows)}`);
  for (const [label, height] of rows) assert.ok(height >= TAP - 0.5, `"${label}" is ${height}px tall`);
  assert.ok(!rows.some(([label]) => label.startsWith('Video call')), `the video call is a row of the menu, not a control: ${JSON.stringify(rows)}`);
  await page.keyboard.press('Escape');
  await page.getByTestId('composer-add').click();
  await page.getByTestId('chat-recent').waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
}

/**
 * A direct chat with the keyboard up, as iOS raises it: the message box sits on the keyboard and the
 * not-connected notice's button stays in sight. (What steps aside while typing: checks-typing-first.)
 */
export async function aDirectChatRidesTheKeyboard({ page, url }) {
  await page.goto(url('app-dm'));
  await page.locator(COMPOSER).waitFor({ state: 'visible' });
  await page.locator('[data-testid="p2p-connect-banner"][data-stage="offer"]').waitFor({ timeout: 10000 });
  const inner = await page.evaluate(() => window.innerHeight);
  const keyboard = 340;
  const pan = 300;
  await page.locator(COMPOSER).focus();
  await page.evaluate(([h, top]) => window.__keyboard(h, top), [inner - keyboard, pan]);
  await frames(page);
  const visible = { top: pan, bottom: pan + inner - keyboard };
  for (const [what, selector] of [['the message box', COMPOSER], ['Send', '[data-testid="chat-composer"] button[type="submit"]'], ['"Send connect request"', '[data-testid="p2p-connect-request"]'], ['the header', '[data-testid="p2p-chat-header"]']]) {
    const box = await rect(page, selector);
    assert.ok(box.height > 0 && box.top >= visible.top - 1 && box.bottom <= visible.bottom + 1, `with the keyboard up, ${what} (${Math.round(box.top)}..${Math.round(box.bottom)}) is outside what is visible (${visible.top}..${visible.bottom})`);
  }
  await page.evaluate(() => window.__keyboard(null, 0));
}

export async function theComposerIsOneLineAndGrows({ page, url }) {
  await page.goto(url('app-channel'));
  const box = page.locator(COMPOSER);
  await box.waitFor({ state: 'visible' });
  const rest = (await box.boundingBox()).height;
  assert.ok(rest <= 48, `the composer rests at ${rest}px; one line is at most 48`);
  assert.deepEqual(await page.evaluate(smallTargets, ['[data-testid="chat-composer"]', TAP]), [], 'composer targets a finger can hit');
  const formats = page.getByTestId('message-type-markdown');
  assert.equal(await formats.isVisible(), false, 'the formats take room before they are asked for');
  // One "+" for a file, the formats and what was opened here; the format in use shows on the button.
  await page.getByTestId('composer-add').click();
  await formats.waitFor({ state: 'visible' });
  assert.deepEqual(await page.evaluate(smallTargets, ['[role="menu"]', TAP]), [], 'the rows of the "+" menu are targets a finger can hit');
  await formats.click();
  assert.equal(await page.getByTestId('composer-add').getAttribute('data-format'), 'markdown', 'the "+" does not show that Markdown is on');
  await page.getByTestId('composer-add').click();
  await page.getByTestId('message-type-text').click();
  await box.fill(Array.from({ length: 12 }, (_, i) => `line ${i}`).join('\n'));
  const grown = (await box.boundingBox()).height;
  assert.ok(grown > rest + 20 && grown <= 164, `twelve lines grow it to ${grown}px (from ${rest}, capped at 160)`);
  await box.fill('');
  assert.equal((await box.boundingBox()).height, rest, 'emptied, it returns to one line');
}

/** As on iOS: the visual viewport shrinks and pans; the layout viewport keeps its size. */
export async function theShellRidesTheKeyboard({ page, url }) {
  await page.goto(url('app-channel'));
  await page.locator(COMPOSER).waitFor({ state: 'visible' });
  await page.locator('[data-testid="message-bubble"]').last().waitFor({ state: 'visible' });
  const parts = { shell: '[data-testid="app-shell"]', bar: 'header.fixed', composer: '[data-testid="chat-composer"]', log: '[data-testid$="-chat-view"]' };
  const measure = async () => Object.fromEntries(await Promise.all(Object.entries(parts).map(async ([k, s]) => [k, await rect(page, s)])));
  const before = await measure();
  const { inner } = await page.evaluate(() => ({ inner: window.innerHeight }));
  const keyboard = 340;
  const pan = 300;
  await page.locator(COMPOSER).focus();
  await page.evaluate(([h, top]) => window.__keyboard(h, top), [inner - keyboard, pan]);
  await frames(page);
  const open = await measure();
  const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 1, `${what}: ${a} where ${b} was expected`);
  near(open.shell.top, pan, 'the shell sits at the panned viewport');
  near(open.shell.height, inner - keyboard, 'the shell is the visible height');
  near(open.composer.bottom, pan + inner - keyboard, 'the composer sits directly on the keyboard');
  assert.ok(open.log.height > 60, `the message list keeps ${open.log.height}px`);
  // The list re-pins to its newest message once its new size is laid out (use-stick-to-bottom).
  let latest = null;
  for (let i = 0; i < 20; i += 1) {
    latest = await rect(page, '[data-testid="message-bubble"] >> nth=-1');
    if (latest.bottom <= open.composer.top + 1 && latest.bottom > open.log.top) break;
    await page.waitForTimeout(50);
  }
  assert.ok(latest.bottom <= open.composer.top + 1 && latest.bottom > open.log.top, `the latest message is out of sight (${latest.top}..${latest.bottom}, list ${open.log.top}..${open.log.bottom})`);
  const sideways = await page.evaluate(() => ({ x: window.scrollX, wide: document.documentElement.scrollWidth - window.innerWidth }));
  assert.deepEqual(sideways, { x: 0, wide: 0 }, 'nothing is shifted sideways');
  await page.evaluate(() => window.__keyboard(null, 0));
  await page.locator(COMPOSER).blur();
  await frames(page);
  const after = await measure();
  const moved = Object.keys(parts).flatMap((k) => ['top', 'left', 'width', 'height'].filter((d) => after[k][d] !== before[k][d]).map((d) => `${k}.${d} ${before[k][d]} -> ${after[k][d]}`));
  assert.deepEqual(moved, [], 'closed, the layout is exactly as before the keyboard');
}

/**
 * The attach dialog on a phone: Send first and alone in the footer, the encrypted copy apart below
 * it; every button a finger's height, the footer's stacked full width, and the whole dialog inside
 * what is visible, with the keyboard closed and open (it opens from a focused composer).
 */
export async function theSendDialogFitsAPhone({ page, url }) {
  await page.goto(url('app-send-file'));
  const dialog = page.getByRole('dialog');
  await dialog.waitFor({ state: 'visible' });
  await dialog.locator('input[type="file"]').setInputFiles({ name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4') });
  await page.getByTestId('file-send').and(page.locator(':enabled')).waitFor({ timeout: 5000 });
  const ids = ['file-send', 'send-to-their-storage'];
  const inside = async (what) => {
    await settled(page);
    const vv = await page.evaluate(() => ({ top: visualViewport.offsetTop, bottom: visualViewport.offsetTop + visualViewport.height, width: innerWidth }));
    const d = await dialog.boundingBox();
    assert.ok(d.y >= vv.top - 0.5 && d.y + d.height <= vv.bottom + 0.5 && d.x >= 0 && d.x + d.width <= vv.width + 0.5,
      `${what}: the dialog (${Math.round(d.y)}..${Math.round(d.y + d.height)}) is outside what is visible (${vv.top}..${vv.bottom})`);
    for (const id of ids) {
      await page.getByTestId(id).scrollIntoViewIfNeeded();
      const b = await page.getByTestId(id).boundingBox();
      assert.ok(b.height >= TAP - 0.5, `${what}: ${id} is ${b.height}px tall`);
      assert.ok(b.y >= vv.top - 0.5 && b.y + b.height <= vv.bottom + 0.5, `${what}: ${id} is off screen`);
      // Its content box: the dialog scrolls once the keyboard shortens it, and WebKit's scrollbar takes width.
      const room = await dialog.evaluate((el) => { const cs = getComputedStyle(el); return el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); });
      assert.ok(b.width >= room - 1, `${what}: ${id} is ${b.width}px of the dialog's ${room}px, not stacked full width`);
    }
  };
  await inside('keyboard closed');
  const send = await page.getByTestId('file-send').boundingBox();
  const copy = await page.getByTestId('send-to-their-storage').boundingBox();
  assert.ok(copy.y >= send.y + send.height, 'the encrypted copy sits below Send, never beside it as an alternative');
  const { inner } = await page.evaluate(() => ({ inner: window.innerHeight }));
  await page.evaluate(([h, top]) => window.__keyboard(h, top), [inner - 340, 300]);
  await frames(page);
  await inside('keyboard open');
  await page.evaluate(() => window.__keyboard(null, 0));
}

// Not getByRole: it leaves out the hidden ⋮ this check exists to count.
const actionButtons = (page) => page.locator('button[aria-label="Message actions"]');
const shownCount = (page) => actionButtons(page).evaluateAll((bs) => bs.filter((b) => b.checkVisibility({ opacityProperty: true })).length);

export async function messageActionsOpenByTouch({ page, url, touch }) {
  await page.goto(url('p2p-conversation'));
  const bubbles = page.getByTestId('message-bubble');
  await bubbles.first().waitFor({ state: 'visible' });
  const total = await actionButtons(page).count();
  assert.ok(total > 0, 'the scenario has messages with actions');
  if (!touch) {
    // A mouse keeps the ⋮ beside the bubble, laid out (hover reveals it).
    const laidOut = await actionButtons(page).evaluateAll((bs) => bs.filter((b) => b.getBoundingClientRect().width > 0).length);
    assert.equal(laidOut, total, 'with a mouse every message keeps its ⋮');
    return;
  }
  assert.equal(await shownCount(page), 0, 'a ⋮ beside every bubble on a touchscreen');
  await bubbles.nth(0).tap();
  assert.equal(await shownCount(page), 1, 'a tap on a bubble shows its ⋮');
  const target = await bubbles.nth(2).boundingBox();
  const at = { x: target.x + 10, y: target.y + target.height / 2 };
  await page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y);
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', clientX: x, clientY: y, isPrimary: true }));
  }, at);
  await page.waitForTimeout(700);
  await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'touch', clientX: x, clientY: y })), at);
  const menu = page.getByRole('menu');
  await menu.waitFor({ state: 'visible', timeout: 2000 });
  await settled(page);
  const box = await menu.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= (await page.evaluate(() => window.innerWidth)) + 0.5, 'the long-press menu is on screen');
  assert.ok(await menu.getByRole('menuitem', { name: 'Copy text' }).isVisible(), 'a long press opens the message menu, with Copy');
}

export const MOBILE_CHAT_CHECKS = { aReadChatReopensOnItsLastMessage, theHeaderIsOneRow, theComposerIsOneLineAndGrows, theShellRidesTheKeyboard, aDirectChatRidesTheKeyboard, messageActionsOpenByTouch, theSendDialogFitsAPhone };

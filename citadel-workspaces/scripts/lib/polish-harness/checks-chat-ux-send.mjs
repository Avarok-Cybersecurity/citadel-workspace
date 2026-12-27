/**
 * Pressing Enter puts the message in the chat in the next frame, in a direct chat, a peer group and
 * a channel, with the far end answering only after 2 s (scenarios-optimistic-send) or refusing.
 * The composer is empty and still focused in that frame. Quick sends stay in the order typed, and
 * when the stored copies arrive no bubble is remounted, moved or doubled. A refused one stays where
 * it was, marked failed, with a Retry reached by keyboard and sized for a finger, and its words are
 * not put back in the composer.
 */
import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

const SLOW_MS = 2000; // ANSWER_MS in scenarios-optimistic-send.jsx
const BOX = '[data-testid="chat-composer"] textarea';
const KINDS = ['dm', 'group', 'channel'];

async function openSend(page, url, scenario) {
  await page.goto(url(scenario), { waitUntil: 'domcontentloaded' });
  await page.locator(BOX).waitFor({ state: 'visible', timeout: 20_000 });
}

/** Types `text`, presses Enter, and reads the chat in the frame after the keydown. */
async function sendAndReadNextFrame(page, text) {
  await page.locator(BOX).fill(text);
  await page.evaluate(({ box, text }) => {
    window.__sent = null;
    const field = document.querySelector(box);
    field.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      requestAnimationFrame(() => {
        const rows = [...document.querySelectorAll('[data-message-id]')].filter((row) => row.textContent.includes(text));
        // Marked, so a row remounted later (a new React key) is told from the one drawn at Send.
        for (const row of rows) row.dataset.drawnAtSend = text;
        window.__sent = { rows: rows.length, box: field.value, focused: document.activeElement === field };
      });
    }, { once: true });
  }, { box: BOX, text });
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => window.__sent !== null, null, { timeout: 5_000 });
  return page.evaluate(() => window.__sent);
}

function assertDrawnAtOnce(sent, text) {
  assert.equal(sent.rows, 1, `"${text}" was not in the chat in the frame after Enter (${sent.rows} rows): it waited for the far end`);
  assert.equal(sent.box, '', `the composer still held "${sent.box}" in the frame after Enter`);
  assert.ok(sent.focused, 'the composer lost focus on Send');
}

/** Each sent row as it stands: its words, whether it is the row drawn at Send, its status and its place. */
const STATUS_ICONS = ['pending', 'sent', 'delivered', 'read', 'failed'].map((s) => `[data-testid="message-status-${s}"]`).join(', ');
const rowsNow = (page, texts) => page.evaluate(({ texts, icons }) => texts.map((text) => {
  const rows = [...document.querySelectorAll('[data-message-id]')].filter((row) => row.textContent.includes(text));
  const row = rows[0];
  const status = row?.querySelector(icons)?.dataset.testid ?? null;
  return { text, count: rows.length, drawnAtSend: row?.dataset.drawnAtSend === text, status, top: row ? row.offsetTop : null };
}), { texts, icons: STATUS_ICONS });

function sendsAppearAtOnceAndSettleInPlace(kind) {
  return async ({ page, url }) => {
    await openSend(page, url, `send-${kind}-slow`);
    const texts = [`first ${kind}`, `second ${kind}`, `third ${kind}`];
    for (const text of texts) assertDrawnAtOnce(await sendAndReadNextFrame(page, text), text);
    const drawn = await rowsNow(page, texts);
    assert.deepEqual(drawn.map((r) => r.status), ['message-status-pending', 'message-status-pending', 'message-status-pending'], 'a message drawn at Send is not marked as still sending');
    const tops = drawn.map((r) => r.top);
    assert.ok(tops[0] < tops[1] && tops[1] < tops[2], `quick sends are not in the order typed: ${JSON.stringify(drawn)}`);

    // The direct chat's sends reach the agent one after another; give every answer time to land.
    await page.waitForFunction((n) => document.querySelectorAll('[data-testid="message-status-sent"]').length >= n, texts.length, { timeout: SLOW_MS * texts.length + 5_000 });
    const settled = await rowsNow(page, texts);
    for (const row of settled) {
      assert.equal(row.count, 1, `"${row.text}" is in the chat ${row.count} times once its stored copy arrived`);
      assert.ok(row.drawnAtSend, `"${row.text}" was redrawn when its stored copy arrived (the bubble remounted)`);
      assert.equal(row.status, 'message-status-sent', `"${row.text}" did not move on to sent`);
    }
    assert.deepEqual(settled.map((r) => r.top), tops, 'a bubble moved when its stored copy arrived');
  };
}

function aRefusedSendStaysWithRetry(kind) {
  return async ({ page, url }) => {
    await openSend(page, url, `send-${kind}-refused`);
    const text = `refused ${kind}`;
    assertDrawnAtOnce(await sendAndReadNextFrame(page, text), text);
    const row = page.locator(`[data-drawn-at-send="${text}"]`);
    await row.locator('[data-testid="message-status-failed"]').waitFor({ state: 'visible', timeout: SLOW_MS + 5_000 });
    assert.ok((await row.innerText()).includes('Permission denied'), 'the failed bubble does not say why it failed');
    assert.equal(await page.locator(BOX).inputValue(), '', 'the refused words were put back in the composer');

    const retry = row.getByRole('button', { name: 'Retry' });
    const fit = await retry.evaluate((button) => ({ height: button.getBoundingClientRect().height, coarse: matchMedia('(pointer: coarse)').matches }));
    assert.ok(fit.height >= (fit.coarse ? 43.5 : 23.5), `Retry is ${Math.round(fit.height)}px tall`);
    await retry.focus();
    assert.ok(await retry.evaluate((button) => document.activeElement === button), 'Retry cannot take keyboard focus');
    await page.keyboard.press('Enter');
    await row.locator('[data-testid="message-status-pending"]').waitFor({ state: 'visible', timeout: 2_000 });
    assert.equal(await page.locator(`[data-message-id]`).filter({ hasText: text }).count(), 1, 'Retry drew a second bubble');
    await row.locator('[data-testid="message-status-failed"]').waitFor({ state: 'visible', timeout: SLOW_MS + 5_000 });
  };
}

const named = (prefix, make) => Object.fromEntries(KINDS.map((kind) => [`${prefix}_${kind}`, Object.assign(make(kind), { colourBlind: true })]));

/**
 * A toast never lies on the composer, and Send takes the click while one is up. In a browser because
 * the toaster's place comes from two layers, Sonner's inline variables and index.css over them: an
 * offset given to Sonner alone read right in jsdom and moved nothing.
 */
async function aToastNeverCoversTheComposer({ page, url }) {
  await openSend(page, url, 'send-dm-under-a-toast');
  await page.locator('[data-sonner-toast][data-mounted="true"]').waitFor();
  await page.locator(BOX).fill('sent under a toast');
  await settled(page);
  const { toast, composer } = await page.evaluate(() => {
    const box = (selector) => { const b = document.querySelector(selector).getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }; };
    return { toast: box('[data-sonner-toast]'), composer: box('[data-testid="chat-composer"]') };
  });
  const apart = toast.bottom <= composer.top || toast.top >= composer.bottom || toast.right <= composer.left || toast.left >= composer.right;
  assert.ok(apart, `the toast lies on the composer: ${JSON.stringify({ toast, composer })}`);
  await page.getByRole('button', { name: 'Send message' }).click({ timeout: 3_000 });
  await page.locator('[data-message-id]', { hasText: 'sent under a toast' }).waitFor({ timeout: 5_000 });
}
aToastNeverCoversTheComposer.colourBlind = true;

export const CHAT_UX_SEND_CHECKS = {
  aToastNeverCoversTheComposer,
  ...named('aSentMessageIsInTheChatInTheNextFrameAndSettlesInPlace', sendsAppearAtOnceAndSettleInPlace),
  ...named('aRefusedSendStaysWhereItWasWithRetry', aRefusedSendStaysWithRetry),
};

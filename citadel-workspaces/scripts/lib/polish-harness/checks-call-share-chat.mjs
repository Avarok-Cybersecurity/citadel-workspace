import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

/**
 * A peer's shared screen in the conversation's own chat (scenario 'call-share-chat': the real
 * P2PChat under a live call whose peer shares a screen). Seen live: the share took the whole
 * column and the messages and composer were pushed off the screen. Measured by bounding box: the
 * share is on screen, the message list keeps room to read, and the composer is in the viewport and
 * takes typing.
 */
const MIN_MESSAGES_PX = 120;

async function chatStaysUsableBesideAScreenShare({ page, url, viewport }) {
  const at = `at ${viewport.width}x${viewport.height}`;
  await page.goto(url('call-share-chat'));
  await page.getByTestId('call-screen-share').waitFor();
  await page.getByTestId('p2p-message-input').waitFor();
  await settled(page);
  const m = await page.evaluate(() => {
    const box = (sel) => { const el = document.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, height: b.height }; };
    return { share: box('[data-testid="call-screen-share"]'), dock: box('[data-testid="call-dock"]'), list: box('[data-testid="p2p-chat-view"]'), input: box('[data-testid="p2p-message-input"]') };
  });
  assert.ok(m.share && m.share.height > 60 && m.share.top >= 0, `${at}: the shared screen is not on screen (${JSON.stringify(m.share)})`);
  assert.ok(m.list && m.list.height >= MIN_MESSAGES_PX, `${at}: the messages have ${Math.round(m.list?.height ?? 0)}px beside the share (need ${MIN_MESSAGES_PX})`);
  assert.ok(m.input && m.input.top >= 0 && m.input.bottom <= viewport.height + 0.5, `${at}: the composer is off screen (${JSON.stringify(m.input)}, viewport ${viewport.height})`);
  const input = page.getByTestId('p2p-message-input');
  await input.click();
  await input.pressSequentially('still here');
  assert.equal(await input.inputValue(), 'still here', `${at}: the composer does not take typing beside a share`);
}

export const CALL_SHARE_CHAT_CHECKS = { chatStaysUsableBesideAScreenShare };

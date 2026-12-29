/**
 * While the link to a contact is down, nothing nobody wrote is announced, and the message the
 * person did write says on itself that it waits. Seen live: "Message not sent" over a call with
 * nothing typed, for the call's own heartbeats. Measured in a browser because a toast is a second
 * layer over the chat: the unit tests see the event, not what is on the screen.
 */
import { strict as assert } from 'node:assert';
import { settled } from './checks-controls.mjs';

const WAITING = 'Are you still there? The picture froze.';
const NOTE = '[data-testid="message-undelivered-note"]';
const TOAST = '[data-sonner-toast]';

async function openLinkDown(page, url, scenario) {
  await page.goto(url(scenario), { waitUntil: 'domcontentloaded' });
  await page.locator('[data-message-id]', { hasText: WAITING }).waitFor({ state: 'visible', timeout: 20_000 });
  // The four refusals were read: a count of no toasts means something only after they were.
  await page.waitForFunction(() => window.__refusalsConsumed === 4, null, { timeout: 5_000 });
  await settled(page);
}

async function aDownLinkAnnouncesNothingAndTheMessageSaysItWaits({ page, url, viewport }) {
  await openLinkDown(page, url, 'send-dm-link-down');
  const note = page.locator(NOTE);
  await note.waitFor({ state: 'visible', timeout: 5_000 });
  assert.match(await note.textContent(), /Not delivered yet, retrying|Waiting for .+ to connect/, 'the waiting message does not say that it waits');
  const box = await note.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= viewport.width + 0.5, `the note ${JSON.stringify(box)} leaves the ${viewport.width}px page`);
  const spill = await note.evaluate((el) => el.scrollWidth - el.clientWidth);
  assert.ok(spill <= 0, `the note's words are cut off by ${spill}px`);
  // A toast is drawn within a frame of its event; a second is long past it.
  await page.waitForTimeout(1_000);
  assert.equal(await page.locator(TOAST).count(), 0, `a toast was shown for frames nobody wrote: "${await page.locator(TOAST).allTextContents()}"`);
}
aDownLinkAnnouncesNothingAndTheMessageSaysItWaits.colourBlind = true;

async function aLostQueuedMessageIsSaidOnceInTheAgentsWords({ page, url, viewport }) {
  await openLinkDown(page, url, 'send-dm-link-down-lost');
  const toast = page.locator(TOAST);
  await toast.waitFor({ state: 'visible', timeout: 5_000 });
  await settled(page);
  assert.equal(await toast.count(), 1, 'the lost message was said more than once, or a refused frame was announced beside it');
  const words = await toast.textContent();
  assert.match(words, /could not be delivered/, `the toast reads "${words}"`);
  assert.doesNotMatch(words, /Message not sent|not open yet/, `the toast reads "${words}"`);
  const box = await toast.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= viewport.width + 0.5, `the toast ${JSON.stringify(box)} leaves the ${viewport.width}px page`);
}
aLostQueuedMessageIsSaidOnceInTheAgentsWords.colourBlind = true;

export const CHAT_UX_LINK_DOWN_CHECKS = { aDownLinkAnnouncesNothingAndTheMessageSaysItWaits, aLostQueuedMessageIsSaidOnceInTheAgentsWords };

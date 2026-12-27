/**
 * A returning reader's chat (check-mobile-fit.mjs), by bounding box and scroll position. The other chat checks
 * open a chat with whatever storage the ones before them left; this one makes its own.
 */
import assert from 'node:assert/strict';

const COMPOSER = '[data-testid="chat-composer"] textarea';
const fromTheEnd = (page) => page.evaluate(() => {
  const list = document.querySelector('[data-testid="message-bubble"]').closest('[role="region"]');
  return { px: Math.round(list.scrollHeight - list.scrollTop - list.clientHeight), scrolls: list.scrollHeight > list.clientHeight, divider: document.querySelector('[data-testid="unread-divider"]') !== null };
});
const readMarkKept = (page) => page.waitForFunction(async () => {
  for (const { name } of await indexedDB.databases()) {
    const db = await new Promise((done, fail) => { const r = indexedDB.open(name); r.onsuccess = () => done(r.result); r.onerror = () => fail(r.error); });
    try {
      if (!db.objectStoreNames.contains('keyValue')) continue;
      const keys = await new Promise((done, fail) => { const r = db.transaction('keyValue').objectStore('keyValue').getAllKeys(); r.onsuccess = () => done(r.result); r.onerror = () => fail(r.error); });
      if (keys.some((k) => String(k).startsWith('chat-read-mark:'))) return true;
    } finally { db.close(); }
  }
  return false;
}, undefined, { polling: 100 });

/**
 * A chat already read is reopened with this browser's storage kept, as every returning reader has it: it opens
 * on its last message and stays there as a keyboard opens and closes. It opened 33px short and followed nothing:
 * the read mark made the first paint land a frame earlier, before a card in the list had its height (live audit D20).
 */
export async function aReadChatReopensOnItsLastMessage({ page, url, touch }) {
  for (const scene of ['app-channel', 'app-space-chat', 'app-dm-history']) {
    await page.goto(url(scene));
    await page.locator('[data-testid="message-bubble"]').last().waitFor({ state: 'visible' });
    await readMarkKept(page);
    for (const visit of [2, 3]) {
      await page.goto(url(scene));
      await page.locator('[data-testid="message-bubble"]').last().waitFor({ state: 'visible' });
      await page.waitForTimeout(700);
      const at = async (when) => { const now = await fromTheEnd(page); assert.ok(now.px <= 1 && !now.divider && (now.scrolls || !touch), `${scene}, visit ${visit}, ${when}: ${JSON.stringify(now)}`); };
      await at('opened');
      if (!touch) continue;
      await page.locator(COMPOSER).focus();
      await page.evaluate(() => window.__keyboard(504, 300));
      await page.waitForTimeout(500);
      await at('keyboard open');
      await page.evaluate(() => window.__keyboard(null, 0));
      await page.waitForTimeout(500);
      await at('keyboard closed');
    }
  }
}

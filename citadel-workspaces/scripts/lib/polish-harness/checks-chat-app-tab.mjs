import { strict as assert } from 'node:assert';
import { openChat, closeChat } from './checks-chat-ux-open.mjs';

/**
 * An app installed into a chat is a tab of that chat, at 390px and on a desktop: it sits in the
 * tab row beside Messages, a 44px target inside the view; choosing it puts the app in place of the
 * conversation and its composer, and Messages brings the conversation back.
 */
const TAB = '[data-testid="chat-tab-app:dev.example.poll"]';

async function aChatGetsAnAppTab({ page, url, viewport }) {
  try {
    await openChat(page, url, 'chat-ux-app-tab');
    const tab = page.locator(TAB);
    await tab.waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal((await tab.textContent()).trim(), 'Quick Poll');
    const b = await tab.boundingBox();
    assert.ok(b.height >= 44 || viewport.width > 600, `the app tab is ${b.height}px tall on the phone`);
    assert.ok(b.x >= 0 && b.x + b.width <= viewport.width + 0.5, `the app tab ${JSON.stringify(b)} leaves the ${viewport.width}px view`);
    await tab.click();
    await page.getByTestId('conversation-app-pane').waitFor({ state: 'visible' });
    assert.equal(await page.getByTestId('conversation-app-pane').getAttribute('data-app-id'), 'dev.example.poll');
    assert.equal(await page.getByTestId('chat-composer').count(), 0, 'the composer stays under an app tab');
    await page.locator('[data-testid="chat-tab-messages"]').click();
    await page.getByTestId('chat-composer').waitFor({ state: 'visible' });
    assert.equal(await page.getByTestId('conversation-app-pane').count(), 0, 'the app stays over the conversation');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 0, `the chat scrolls sideways by ${overflow}px`);
  } finally { await closeChat(page); }
}

export const CHAT_APP_TAB_CHECKS = { aChatGetsAnAppTab };

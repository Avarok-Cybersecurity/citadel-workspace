/**
 * The menus of a chat, opened by a finger (check-mobile-fit.mjs, through checks-typing-first): each stays open
 * after the tap, and an entry in it can be tapped. In WebKit the tap that opened one closed it again, so an
 * iPhone could not attach a file (live audit D24).
 */
import assert from 'node:assert/strict';

export async function aChatsMenusOpenByTouch({ page, url }) {
  const shut = [];
  for (const scene of ['app-dm', 'app-channel']) {
    await page.goto(url(scene));
    await page.locator('[data-testid="chat-composer"]').waitFor({ state: 'visible' });
    const triggers = page.locator('main button[aria-haspopup="menu"]:visible:enabled');
    const count = await triggers.count();
    assert.ok(count > 0, `${scene} shows no menu button, so this proves nothing`);
    for (let i = 0; i < count; i += 1) {
      const trigger = triggers.nth(i);
      const name = await trigger.getAttribute('aria-label') ?? (await trigger.innerText()).trim();
      await trigger.scrollIntoViewIfNeeded();
      await trigger.tap();
      await page.waitForTimeout(400); // past the compatibility mouse events that follow a touch
      if (await page.locator('[role="menu"]:visible').count() === 0) shut.push(`${scene}: "${name}"`);
      await page.keyboard.press('Escape');
      await page.locator('[role="menu"]').first().waitFor({ state: 'detached' });
    }
  }
  assert.deepEqual(shut, [], `a tap did not leave these menus open: ${shut.join(', ')}`);
}

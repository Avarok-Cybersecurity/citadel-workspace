/**
 * A message's ⋮ on a touchscreen, in a real engine with touch emulated: not drawn at rest (a ⋮
 * beside every bubble drew a column of dots down a phone), shown by a tap on the message, a 44px
 * target whose tap opens the one menu, hidden again when the menu closes; a long press opens the
 * same menu, lifting that finger over an item picks nothing, and a tap straight after it is a tap,
 * not the long press's echo.
 *
 * Its own context: the matrix's pages have a mouse, where the ⋮ is revealed on hover instead.
 */
import { strict as assert } from 'node:assert';
import { newParityContext } from '../ci-parity.mjs';
import { openChat, closeChat } from './checks-chat-ux-open.mjs';
import { layerTakesKeys } from '../layer-takes-keys.mjs';

const ID = 'm28';

async function onATouchscreenTheDotsWaitForATap({ page, url, viewport }) {
  const context = await newParityContext(page.context().browser(), { viewport, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
  try {
    const touch = await context.newPage();
    await openChat(touch, url, 'chat-ux-read');
    assert.ok(await touch.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the context is not emulating touch, so this check proves nothing');
    const row = touch.locator(`[data-message-id="${ID}"] [data-testid="message-row"]`);
    const text = row.locator('p').first();
    const dots = row.getByRole('button', { name: 'Message actions', includeHidden: true });
    const menu = touch.getByTestId('bubble-menu');
    const shown = () => dots.evaluate((el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
    const opened = (how) => menu.waitFor({ state: 'visible', timeout: 3000 }).catch(() => { throw new Error(`${how} did not open the menu`); });
    const close = async () => { await layerTakesKeys(touch); await touch.keyboard.press('Escape'); await menu.waitFor({ state: 'detached', timeout: 3000 }); };

    assert.equal(await shown(), false, 'the ⋮ is drawn beside a message nobody has touched');
    await text.tap();
    assert.equal(await shown(), true, 'a tap on the message did not show its ⋮');
    const box = await dots.boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44, `the ⋮ is a ${box.width}x${box.height} target`);
    await dots.tap();
    await opened('a tap on the ⋮');
    await close();
    assert.equal(await shown(), false, 'the ⋮ stayed after its menu closed');

    // Held, then lifted over a reaction: on a phone the menu opens over the bubble, under the finger
    // still down, and Radix selects an item on a pointerup it never saw go down.
    await text.evaluate(async (el, ms) => {
      const r = el.getBoundingClientRect();
      const at = { bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: true, pointerId: 9, clientX: r.left + 10, clientY: r.top + 5 };
      el.dispatchEvent(new PointerEvent('pointerdown', at));
      await new Promise((done) => setTimeout(done, ms));
      const item = document.querySelector('[data-testid="bubble-menu"] [role="menuitem"][data-emoji]');
      if (item === null) throw new Error('the long press opened no menu with a reaction to lift the finger over');
      const box = item.getBoundingClientRect();
      const over = { ...at, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
      item.dispatchEvent(new PointerEvent('pointerup', over));
      item.dispatchEvent(new MouseEvent('click', over));
    }, 650);
    await opened('a long press');
    await touch.waitForTimeout(300);
    assert.equal(await menu.count(), 1, 'lifting the finger that long-pressed closed the menu');
    assert.equal(await touch.locator(`[data-message-id="${ID}"] [data-testid="reaction-chip"]`).count(), 0, 'lifting the finger that long-pressed picked a reaction');
    assert.equal(await shown(), true, 'the ⋮ is not drawn while the long press menu is open');
    await close();
    await text.tap();
    assert.equal(await shown(), true, 'a tap straight after a long press was swallowed as its echo');
    await closeChat(touch);
  } finally {
    await context.close();
  }
}

export const CHAT_UX_TOUCH_CHECKS = { onATouchscreenTheDotsWaitForATap };

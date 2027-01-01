/**
 * A bubble's context menu in a real engine: right-click and a long press open it (a tap does
 * not), the keyboard opens it and gets focus back, reacting adds a chip and a second emoji a
 * second chip, the most used emoji moves to the front of the bar, and Copy puts the text on the
 * clipboard. Targets are 44px, the menu fits the screen, and axe finds nothing serious.
 */
import { strict as assert } from 'node:assert';
import { AxeBuilder } from '@axe-core/playwright';
import { openChat, closeChat } from './checks-chat-ux-open.mjs';
import { layerTakesKeys } from '../layer-takes-keys.mjs';

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const row = (page, id) => page.locator(`[data-message-id="${id}"] [data-testid="message-row"]`);
const menu = (page) => page.getByTestId('bubble-menu');
const textOf = (i) => `The tables from yesterday need a second pair of eyes before we publish them. (${i})`;

/**
 * Open, placed and still. Radix mounts the menu off-screen (translate(0, -200%)) until it has
 * measured it, then it zooms in: "visible" alone is true for a frame or two before either is done,
 * and a box read or a click then lands on where the menu is not.
 */
async function settled(page) {
  await menu(page).waitFor({ state: 'visible', timeout: 3000 });
  await page.waitForFunction(() => {
    const content = document.querySelector('[data-testid="bubble-menu"]');
    const wrapper = content?.closest('[data-radix-popper-content-wrapper]');
    if (!content || !wrapper || wrapper.style.transform.includes('-200%')) return false;
    return content.getAnimations({ subtree: true }).every((a) => a.playState !== 'running');
  }, undefined, { timeout: 3000 });
}

async function rightClick(page, id) {
  await row(page, id).locator('p').first().click({ button: 'right' });
  await settled(page);
}

async function closeMenu(page) {
  await layerTakesKeys(page);
  await page.keyboard.press('Escape');
  await menu(page).waitFor({ state: 'detached', timeout: 3000 });
}

const frequent = (page) => menu(page).getByTestId('reaction-frequent').evaluateAll((items) => items.map((e) => e.getAttribute('data-emoji')));

async function react(page, id, emoji) {
  await rightClick(page, id);
  const direct = menu(page).getByRole('menuitem', { name: `React with ${emoji}` });
  if (await direct.count() === 0) await menu(page).getByRole('menuitem', { name: 'More reactions' }).click();
  await menu(page).getByRole('menuitem', { name: `React with ${emoji}` }).first().click();
  await menu(page).waitFor({ state: 'detached', timeout: 3000 });
}

async function rightClickOpensAFittingMenu({ page, url, viewport }) {
  try {
    await openChat(page, url, 'chat-ux-read');
    await rightClick(page, 'm29');
    const box = await menu(page).boundingBox();
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width + 0.5 && box.y + box.height <= viewport.height + 0.5, `the menu ${JSON.stringify(box)} leaves the ${viewport.width}x${viewport.height} viewport`);
    const bar = await menu(page).getByTestId('reaction-bar').boundingBox();
    const list = await menu(page).getByRole('menuitem', { name: 'Reply' }).boundingBox();
    assert.ok(bar.y + bar.height <= list.y, 'the reaction bar is not above the actions');
    for (const item of await menu(page).getByRole('menuitem').all()) {
      const b = await item.boundingBox();
      assert.ok(b.height >= 44, `"${await item.getAttribute('aria-label') ?? await item.textContent()}" is ${b.height}px tall`);
    }
    for (const item of await menu(page).getByTestId('reaction-frequent').all()) {
      const b = await item.boundingBox();
      assert.ok(b.width >= 44 && b.height >= 44, `an emoji is a ${b.width}x${b.height} target`);
    }
    const { violations } = await new AxeBuilder({ page }).include('[data-testid="bubble-menu"]').include('[data-message-id="m29"]').withTags(WCAG).analyze();
    const blocking = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    assert.equal(blocking.length, 0, blocking.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`).join('; '));
    await closeMenu(page);
  } finally { await closeChat(page); }
}

async function aLongPressOpensTheMenuAndATapDoesNot({ page, url }) {
  try {
    await openChat(page, url, 'chat-ux-read');
    await page.evaluate(() => { window.buzzes = 0; Object.defineProperty(navigator, 'vibrate', { configurable: true, value: () => { window.buzzes += 1; return true; } }); });
    const press = (held) => row(page, 'm28').locator('p').first().evaluate(async (el, ms) => {
      const box = el.getBoundingClientRect();
      const at = { bubbles: true, cancelable: true, pointerType: 'touch', isPrimary: true, pointerId: 7, clientX: box.left + 10, clientY: box.top + 5 };
      el.dispatchEvent(new PointerEvent('pointerdown', at));
      await new Promise((r) => setTimeout(r, ms));
      el.dispatchEvent(new PointerEvent('pointerup', at));
    }, held);
    await press(150);
    await page.waitForTimeout(400);
    assert.equal(await menu(page).count(), 0, 'a tap opened the menu');
    await press(650);
    await settled(page);
    assert.equal(await page.evaluate(() => window.buzzes), 1, 'no haptic tick on the long press');
    assert.ok(await page.evaluate(() => document.getSelection().isCollapsed), 'the long press selected text');
    await closeMenu(page);
  } finally { await closeChat(page); }
}

async function theKeyboardOpensTheMenuAndGetsFocusBack({ page, url }) {
  try {
    await openChat(page, url, 'chat-ux-read');
    for (const key of ['Shift+F10', 'ContextMenu']) {
      await row(page, 'm29').focus();
      await page.keyboard.press(key);
      await settled(page);
      assert.ok(await menu(page).evaluate((m) => m.contains(document.activeElement)), `${key}: focus did not move into the menu`);
      await closeMenu(page);
      assert.ok(await row(page, 'm29').evaluate((r) => r === document.activeElement), `${key}: focus did not come back to the message`);
    }
  } finally { await closeChat(page); }
}

async function reactingAddsAChipPerEmoji({ page, url }) {
  try {
    await openChat(page, url, 'chat-ux-read');
    const chips = page.locator('[data-message-id="m29"] [data-testid="reaction-chip"]');
    assert.equal(await chips.count(), 0);
    await react(page, 'm29', '👍');
    await chips.first().waitFor({ state: 'visible', timeout: 3000 });
    await react(page, 'm29', '🚀');
    await chips.nth(1).waitFor({ state: 'visible', timeout: 3000 });
    assert.deepEqual(await chips.evaluateAll((cs) => cs.map((c) => [c.textContent, c.getAttribute('aria-pressed')])), [['👍1', 'true'], ['🚀1', 'true']]);
    await chips.first().click();
    await page.waitForFunction(() => document.querySelectorAll('[data-message-id="m29"] [data-testid="reaction-chip"]').length === 1, undefined, { timeout: 3000 });
  } finally { await closeChat(page); }
}

async function theMostUsedEmojiMovesToTheFront({ page, url }) {
  try {
    await openChat(page, url, 'chat-ux-read');
    await rightClick(page, 'm29');
    assert.deepEqual(await frequent(page), ['👍', '❤️', '😂', '🎉'], 'not the defaults before any use');
    await closeMenu(page);
    await react(page, 'm29', '🚀');
    await react(page, 'm28', '🚀');
    await rightClick(page, 'm27');
    assert.deepEqual(await frequent(page), ['🚀', '👍', '❤️', '😂'], 'the most used is not first');
    await closeMenu(page);
  } finally { await closeChat(page); }
}

async function copyPutsTheTextOnTheClipboard({ page, url }) {
  const engine = page.context().browser().browserType().name();
  try {
    if (engine === 'chromium') await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(url('x')).origin });
    await openChat(page, url, 'chat-ux-read');
    await rightClick(page, 'm29');
    await menu(page).getByRole('menuitem', { name: 'Copy text' }).click();
    await menu(page).waitFor({ state: 'detached', timeout: 3000 });
    // Read back the way a person would: pasted into a text box.
    const box = await page.evaluate(() => { const t = document.createElement('textarea'); t.id = 'paste-here'; document.body.append(t); return t.id; });
    await page.locator(`#${box}`).focus();
    await page.keyboard.press('ControlOrMeta+V');
    assert.equal(await page.locator(`#${box}`).inputValue(), textOf(29));
  } finally {
    await page.evaluate(() => document.getElementById('paste-here')?.remove());
    if (engine === 'chromium') await page.context().clearPermissions();
    await closeChat(page);
  }
}

export const CHAT_UX_MENU_CHECKS = {
  rightClickOpensAFittingMenu,
  aLongPressOpensTheMenuAndATapDoesNot,
  theKeyboardOpensTheMenuAndGetsFocusBack,
  reactingAddsAChipPerEmoji,
  theMostUsedEmojiMovesToTheFront,
  copyPutsTheTextOnTheClipboard,
};

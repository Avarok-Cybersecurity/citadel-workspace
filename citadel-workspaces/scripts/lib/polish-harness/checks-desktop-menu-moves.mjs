import { strict as assert } from 'node:assert';
import { ground } from './checks-desktop-ground.mjs';

/**
 * A right click while a menu is open, in a real browser with its motions on: the open menu goes to
 * the new place and is of what was pressed there. The library keeps a menu where it first opened
 * for as long as it is on screen, its leaving included, so only its box tells. Each press is outside the menu that is open.
 */
const CSV = '[data-key="file:budget.csv"]';
/** The corner a menu opens at is beside the pointer, unless the desktop's edge turns it. */
const NEAR = 12;

async function stoodAt(page, menu, at, what) {
  await menu.waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('[role="menu"]')].every((el) => el.getAnimations().every((a) => a.playState === 'finished')));
  assert.equal(await page.getByRole('menu').count(), 1, `${what}: more than one menu is open`);
  // Longer than the frame in which a menu that left gives the keyboard back: this one must keep it.
  await page.waitForTimeout(100);
  assert.ok(await menu.evaluate((el) => el.contains(document.activeElement)), `${what}: the open menu has not got the keyboard`);
  const box = await menu.boundingBox();
  assert.ok(Math.abs(box.x - at.x) <= NEAR && Math.abs(box.y - at.y) <= NEAR, `${what}: pressed at ${Math.round(at.x)},${Math.round(at.y)}, the menu is at ${Math.round(box.x)},${Math.round(box.y)}`);
}

async function aRightClickElsewhereMovesTheMenu({ page, url, viewport }) {
  if (viewport.width < 768) return;
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await ground(page, url);
  const room = await page.locator('.desk-room').boundingBox();
  const press = (at) => page.mouse.click(at.x, at.y, { button: 'right' });
  const ofGround = page.getByTestId('desk-ground-menu');
  for (const [i, at] of [{ x: 860, y: 80 }, { x: 540, y: 150 }, { x: 860, y: 110 }].map((p) => ({ x: room.x + p.x, y: room.y + p.y })).entries()) {
    await press(at);
    await stoodAt(page, ofGround, at, `right click ${i + 1} on the desktop`);
  }
  const icon = await page.locator(CSV).boundingBox();
  const onIcon = { x: icon.x + icon.width / 2, y: icon.y + 20 };
  await press(onIcon);
  await stoodAt(page, page.getByTestId('desk-icon-menu'), onIcon, 'then on an icon');
  const back = { x: room.x + 620, y: room.y + 140 };
  await press(back);
  await stoodAt(page, ofGround, back, 'then on the desktop again');
  await page.keyboard.press('Escape');
  await ofGround.waitFor({ state: 'detached' });
}
aRightClickElsewhereMovesTheMenu.colourBlind = true;

export const DESKTOP_MENU_MOVES_CHECKS = { aRightClickElsewhereMovesTheMenu };

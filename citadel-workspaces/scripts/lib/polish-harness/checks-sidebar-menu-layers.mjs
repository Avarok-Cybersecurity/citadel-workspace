/**
 * Escape closes the member row's ⋮ menu whatever else is open above the page, wherever the pointer and
 * focus are, and gives focus back to the ⋮.
 *
 * Radix hands Escape to the dismissable layer opened last. The row's tooltip wraps the row, and the
 * pointer reaching the row while the menu was open showed it ABOVE the menu: Escape closed the
 * tooltip and left the menu open (UI run 48965614712, in both engines when forced).
 */
import { strict as assert } from 'node:assert';

/** Every open layer and where focus is, for a failure to name what took the key. */
export function layersNow(page) {
  return page.evaluate(() => ({
    focus: document.activeElement?.getAttribute('data-testid') ?? document.activeElement?.tagName ?? null,
    menus: [...document.querySelectorAll('[role="menu"]')].map((m) => m.getAttribute('data-state')),
    tooltips: [...document.querySelectorAll('[role="tooltip"]')].map((t) => t.textContent?.slice(0, 40) ?? ''),
    poppers: document.querySelectorAll('[data-radix-popper-content-wrapper]').length,
  }));
}

/**
 * Waits until the open menu answers Escape. Radix adds a layer to its stack in an effect and reads the
 * layer's place from the render, so for the renders between the menu appearing and the one after it is
 * stacked an Escape is ignored and the menu stays open (an Escape sent the instant the menu is in the DOM
 * was dropped in 8 of 8 legs; UI run 49085949768 sent one 3 ms after it). The render that stacks it is
 * the one that sets the modal menu's own pointer-events to auto (an Escape sent in that mutation was
 * honoured in 8 of 8 legs); the two frames after it are margin.
 * Nobody presses a key within a frame of a menu opening: this is the harness being faster than a hand.
 */
export async function menuTakesKeys(page) {
  const stacked = await page.waitForFunction(() => document.querySelector('[role="menu"]')?.style.pointerEvents === 'auto', null, { timeout: 3000 }).then(() => true, () => false);
  if (!stacked) assert.fail(`the open menu was never stacked as a modal layer; ${JSON.stringify(await layersNow(page))}`);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

/** Presses Escape once the menu takes keys; the menu must go and focus must land on `trigger` (a test id). */
export async function escapeClosesTheMenu(page, trigger, why) {
  await menuTakesKeys(page);
  const before = await layersNow(page);
  await page.keyboard.press('Escape');
  const gone = await page.getByRole('menu').waitFor({ state: 'detached', timeout: 3000 }).then(() => true, () => false);
  if (!gone) assert.fail(`${why}; before Escape ${JSON.stringify(before)}, after ${JSON.stringify(await layersNow(page))}`);
  const after = await layersNow(page);
  assert.equal(after.focus, trigger, `Escape closed the menu but focus went to ${after.focus}, not back to ${trigger}`);
}

const ROW = '[data-sidebar="menu-button"][data-testid="member-row-alejandro"]';
const TRIGGER = 'member-menu-alejandro';

async function escapeClosesTheMemberMenuWhenThePointerReachesTheRow({ page, url }) {
  await page.goto(url('sidebar-people'));
  const row = page.locator(ROW);
  await row.waitFor({ state: 'visible' });
  await page.getByTestId(TRIGGER).click();
  await page.getByRole('menu').waitFor({ state: 'visible', timeout: 3000 });
  const box = await row.boundingBox();
  // Onto the row's name, away from the ⋮; the harness shows tooltips with no delay.
  await page.mouse.move(box.x + 40, box.y + box.height / 2, { steps: 5 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await escapeClosesTheMenu(page, TRIGGER, 'Escape left the member menu open once the pointer reached its row');
}

/** A keyboard user's menu: opened with Enter, focus taken off it, the pointer nowhere near; Escape still closes it. */
async function escapeClosesTheMemberMenuWithFocusOffIt({ page, url }) {
  await page.goto(url('sidebar-people'));
  await page.locator(ROW).waitFor({ state: 'visible' });
  await page.getByTestId(TRIGGER).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menu').waitFor({ state: 'visible', timeout: 3000 });
  // Stacked first, so the menu's own move of focus into itself has happened before focus is taken away.
  await menuTakesKeys(page);
  await page.mouse.move(1, 1);
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  const focus = (await layersNow(page)).focus;
  assert.ok(focus === 'BODY', `focus should be off the menu before Escape, it is on ${focus}`);
  await escapeClosesTheMenu(page, TRIGGER, 'Escape left the member menu open with focus off it');
}

export const SIDEBAR_MENU_LAYER_CHECKS = { escapeClosesTheMemberMenuWhenThePointerReachesTheRow, escapeClosesTheMemberMenuWithFocusOffIt };

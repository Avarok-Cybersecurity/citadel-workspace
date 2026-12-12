/**
 * Escape closes the member row's ⋮ menu whatever else is open above the page.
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

/** Presses Escape and waits for the open menu to go; when it does not, names the layers and focus before and after. */
export async function escapeClosesTheMenu(page, why) {
  const before = await layersNow(page);
  await page.keyboard.press('Escape');
  const gone = await page.getByRole('menu').waitFor({ state: 'detached', timeout: 3000 }).then(() => true, () => false);
  if (!gone) assert.fail(`${why}; before Escape ${JSON.stringify(before)}, after ${JSON.stringify(await layersNow(page))}`);
}

async function escapeClosesTheMemberMenuWhenThePointerReachesTheRow({ page, url }) {
  await page.goto(url('sidebar-people'));
  const row = page.locator('[data-sidebar="menu-button"][data-testid="member-row-alejandro"]');
  await row.waitFor({ state: 'visible' });
  await page.getByTestId('member-menu-alejandro').click();
  await page.getByRole('menu').waitFor({ state: 'visible', timeout: 3000 });
  const box = await row.boundingBox();
  // Onto the row's name, away from the ⋮; the harness shows tooltips with no delay.
  await page.mouse.move(box.x + 40, box.y + box.height / 2, { steps: 5 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await escapeClosesTheMenu(page, 'Escape left the member menu open once the pointer reached its row');
}

export const SIDEBAR_MENU_LAYER_CHECKS = { escapeClosesTheMemberMenuWhenThePointerReachesTheRow };

/**
 * A space's bar has one "⋯" (data-testid="office-more"), and Edit, Share, Messages and Settings are
 * rows of its menu: none of them is in the page until the menu is open. Open it before looking for one.
 */
import type { Page } from 'playwright';

/** Opens the space's menu unless it is open already. */
export async function openSpaceMenu(page: Page): Promise<void> {
  const more = page.getByTestId('office-more').first();
  if ((await more.getAttribute('aria-expanded')) === 'true') return;
  await more.click();
  await page.getByRole('menu').first().waitFor({ state: 'visible' });
}

/**
 * A direct chat's header has one "⋯" (data-testid="chat-more-actions"), and Shared files, Calendar,
 * Share and Chat settings are rows of its menu at every width: none of them is in the page until the
 * menu is open. The call and video-call buttons stay in the header itself. Open the menu before
 * looking for one of its rows.
 */
import type { Page } from 'playwright';

/** Opens the chat's menu unless it is open already. */
export async function openChatMenu(page: Page): Promise<void> {
  const more = page.getByTestId('chat-more-actions').first();
  if ((await more.getAttribute('aria-expanded')) === 'true') return;
  await more.click();
  await page.getByRole('menu').first().waitFor({ state: 'visible' });
}

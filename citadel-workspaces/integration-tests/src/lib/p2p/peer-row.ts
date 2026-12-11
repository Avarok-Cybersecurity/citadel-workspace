/**
 * The sidebar row that addresses a person, wherever the sidebar lists them.
 *
 * A person is listed once (owner-approved sidebar design, revision 2): a member of the selected node
 * in Members, carrying the chat; anyone else under Conversations. Both rows carry `data-peer-cid`
 * and `data-peer-username`, so a helper that asked for `peer-row-<username>` -- the Conversations
 * row alone -- no longer finds a contact who is also a member. These find either.
 *
 * The sidebar shows five members (and anyone with unread); the rest are reached through "View all",
 * whose rows carry the same attributes. A person a test has just met is usually one of the rest in
 * the shared CI workspace, so `withPersonShown` opens that dialog when the sidebar has no row for them.
 */
import type { Locator, Page } from 'playwright';

const quoted = (username: string): string => JSON.stringify(username);

/** The row that opens the chat with `username`: a member row they can be reached from, or a contact or chat row. */
export function peerRow(page: Page, username: string): Locator {
  return page.locator(`[data-peer-cid][data-peer-username=${quoted(username)}]`);
}

/** That row, only while `username` is your contact: its text then carries their connection status. */
export function contactRow(page: Page, username: string): Locator {
  return page.locator(`[data-peer-cid][data-peer-username=${quoted(username)}][data-contact="true"]`);
}

/**
 * Runs `use` while `username`'s row can be found: as it is, when the sidebar draws one; otherwise
 * with the all-members dialog open, closed again afterwards (unless `use` closed it, as opening a
 * chat from it does). The page-wide `peerRow`/`contactRow` match the dialog's rows too.
 */
export async function withPersonShown<T>(page: Page, username: string, use: () => Promise<T>): Promise<T> {
  const viewAll: Locator = page.getByTestId('members-view-all');
  if ((await peerRow(page, username).count()) > 0 || (await viewAll.count()) === 0) return use();
  await viewAll.first().click();
  const dialog: Locator = page.getByTestId('node-members-dialog');
  await dialog.waitFor({ state: 'visible', timeout: 10_000 });
  try {
    return await use();
  } finally {
    if ((await dialog.count()) > 0) {
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'detached', timeout: 10_000 });
    }
  }
}

/** The same selectors for code that runs in the page (page.evaluate). */
export const PEER_ROW_SELECTOR: string = '[data-peer-cid][data-peer-username]';

/**
 * The sidebar row that addresses a person, wherever the sidebar lists them.
 *
 * A person is listed once (owner-approved sidebar design, revision 2): a member of the selected node
 * in Members, carrying the chat; anyone else under Conversations. Both rows carry `data-peer-cid`
 * and `data-peer-username`, so a helper that asked for `peer-row-<username>` -- the Conversations
 * row alone -- no longer finds a contact who is also a member. These find either.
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

/** The same selectors for code that runs in the page (page.evaluate). */
export const PEER_ROW_SELECTOR: string = '[data-peer-cid][data-peer-username]';

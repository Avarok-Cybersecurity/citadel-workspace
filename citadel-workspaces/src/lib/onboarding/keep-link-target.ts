/**
 * What an account link's target leaves behind for the workspace once the account is open.
 *
 * - A wake (`wake:<token>`, raised by the agent) is kept as the wake link it is, for this
 *   account on this link's server (share/pending-redirect.ts `keepWakeLink`): it resolves only
 *   through that account's session, as a pushed notice's link does. Without a server the link
 *   cannot say which workspace minted it, so nothing is kept and the account still opens.
 * - The sign-in is acted on by the link itself (open-account-link.ts); nothing is kept.
 * - Anything else is stashed for the part of the workspace that opens it (link-target.ts).
 */
import type { HandoffStorage } from '@/lib/chat/draft-handoff';
import { debugLog } from '@/lib/debug-config';
import { keepWakeLink } from '@/lib/share/pending-redirect';
import type { AccountLink } from './account-link';
import { stashLinkTarget } from './link-target';

export function keepLinkTarget(link: AccountLink, storage: HandoffStorage | null): void {
  const open: AccountLink['open'] = link.open;
  if (open === undefined || open.kind === 'sign-in') return;
  if (open.kind !== 'wake') {
    stashLinkTarget(open);
    return;
  }
  if (link.server === undefined) {
    debugLog('Landing', 'A wake link names no server; the account opens without it');
    return;
  }
  if (!keepWakeLink({ token: open.token, server: link.server, account: link.username }, storage)) {
    debugLog('Landing', 'A malformed wake link was dropped');
  }
}

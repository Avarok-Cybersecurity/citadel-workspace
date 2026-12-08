/**
 * The production `MailboxWakePort`. The server's mailbox (take, then ack) is not served yet, so
 * waking means bringing this tab's selected session back online: the sender's agent is still
 * retrying, and delivers as soon as the session answers. When the mailbox lands this port runs
 * the messenger's `on_notice(notice)` instead, and wake.ts does not change.
 */
import { connectionManager } from '@/lib/connection/service';
import type { MailboxWakePort, WakeRequest } from './wake';

export const sessionWakePort: MailboxWakePort = {
  async fetchWaiting(_request: WakeRequest): Promise<void> {
    // Boot initializes the connection manager (useConnectionHandler); a wake waits for it.
    await connectionManager.waitForReady();
    if (!connectionManager.initialized) throw new Error('push wake: the connection to the Citadel agent did not start');
    await connectionManager.resumeSelectedSession();
  },
};

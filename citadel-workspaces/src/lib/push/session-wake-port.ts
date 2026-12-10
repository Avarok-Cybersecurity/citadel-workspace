/**
 * The production `MailboxWakePort`. A wake carries no message: what the notice points at in the
 * mailbox is the wake itself, which the agent takes and lets go as the session's messenger opens.
 * So waking means bringing this tab's selected session back online: the sender's agent is still
 * retrying over ILM, and delivers the message as soon as the session answers.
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

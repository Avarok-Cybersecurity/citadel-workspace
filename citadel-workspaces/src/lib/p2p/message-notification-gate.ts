/**
 * A peer's message for a session this tab is still becoming waits for it (sessions/held-arrivals).
 *
 * Signing in, the agent delivers what queued while the account was away, and this tab can hear it
 * before it acts as that account. The handler sent such a message to the follower tabs as "not
 * mine", where no tab is that session either; the reader never saw it.
 */
import { BroadcastChannelService } from '../broadcast-channel-service';
import { browserArrivalGate } from '../sessions/arrival-gate-browser';
import type { ArrivalGate } from '../sessions/arrival-gate';
import { isByteArray } from '@/lib/utils/encoding-utils';
import { debugLog } from '@/lib/debug-config';
import type { MessageNotificationPayload } from './message-handler-types';

/**
 * Another session's: to the follower tabs, where its owner matches the cid
 * (handleP2PNotification). A tab with no session refuses too: the leader is often the landing
 * page, logged in as nobody, and must not store another account's messages as its own.
 */
function toFollowerTabs(notification: MessageNotificationPayload): void {
  if (!isByteArray(notification.message)) {
    debugLog('P2PMessageHandler', 'Unexpected message format (expected a Uint8Array):', typeof notification.message);
    return;
  }
  debugLog('MessageHandler', '[P2P] Message not for this tab\'s session, broadcasting to follower tabs');
  BroadcastChannelService.getInstance().broadcastP2PNotification({ notification, messageBytes: notification.message });
}

export function messageNotificationGate(
  currentCid: () => Promise<bigint | null>,
  deliver: (notification: MessageNotificationPayload, self: bigint) => Promise<void>,
): ArrivalGate<MessageNotificationPayload> {
  return browserArrivalGate<MessageNotificationPayload, bigint>({
    label: 'MessageHandler',
    self: currentCid,
    cidOf: (self: bigint): bigint => self,
    deliver,
    notOurs: toFollowerTabs,
  });
}

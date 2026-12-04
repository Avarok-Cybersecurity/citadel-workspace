/**
 * Onboarding's push subscription, after the tap asked for permission (onboarding-seam.ts): this
 * tab's signed-in session, this browser, and subscribe.ts's decisions.
 */
import { connectionManager } from '@/lib/connection/service';
import type { PushSubscriptionOutcome } from '@/lib/mobile-onboarding/lane-seams';
import type { StoredSession } from '@/types/session-types';
import { browserPushIO } from './push-browser';
import { subscribeWithPermission } from './subscribe';

export async function subscribeThisSession(permission: Promise<NotificationPermission>): Promise<PushSubscriptionOutcome> {
  const session: StoredSession | null = await connectionManager.getTabSelectedSession();
  const cid: bigint | undefined = session?.cid;
  if (cid === undefined) throw new Error('notifications are turned on for a signed-in account, and this tab has none');
  return subscribeWithPermission(permission, cid, browserPushIO);
}

/**
 * "Turn on notifications", from a click, wherever the button is: the workspace's question, the
 * bell, the Calendar's settings. One function, so every button does the same.
 *
 * The browser is asked first, before anything is awaited: Safari and Firefox accept the request
 * only within the click. With the agent in the page, the permission alone reaches nobody once the
 * window is closed, so this device is also subscribed to Web Push. An installed agent keeps
 * running, so the permission is all it lacks.
 */
import { heldForTheOs, askOsPermission, readOsPermission } from '@/lib/notification-service/os-permission';
import type { OsPermission } from '@/lib/notification-service/os-decision';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { mobileSeam, type PushSubscriptionOutcome, type SubscribeToPush } from '@/lib/mobile-onboarding/lane-seams';
import { browserPushSupport } from '@/lib/push/browser-support';
import { afterPermission, type AskRecord } from './ask-record';
import { answerAsk } from './answer-store';

export interface TurnedOn {
  readonly permission: OsPermission;
  /** Whether a closed window is told too: subscribed, once they next sign in, not needed (an installed agent), or not possible here. */
  readonly whenClosed: 'subscribed' | 'waits-for-sign-in' | 'agent' | 'unavailable';
}

/** Call from a click handler only. */
export async function turnOnNotifications(): Promise<TurnedOn> {
  const subscribe: SubscribeToPush | null = mobileSeam('subscribeToPush');
  const push: boolean = agentMode.get() === 'worker' && subscribe !== null && browserPushSupport().kind === 'supported';
  let outcome: PushSubscriptionOutcome | null = null;
  if (push && subscribe !== null) {
    // Asks the browser itself, at once (lib/push/onboarding-seam.ts).
    outcome = await subscribe().catch((error: unknown): null => {
      console.error('[notifications] allowed, but this device could not be subscribed for while Citadel is closed', error);
      return null;
    });
  } else await askOsPermission();
  const permission: OsPermission = readOsPermission();
  if (permission === 'granted') heldForTheOs.set(false);
  answerAsk((record: AskRecord, now: number): AskRecord => afterPermission(record, permission, now));
  return { permission, whenClosed: outcome === 'subscribed' || outcome === 'waits-for-sign-in' ? outcome : agentMode.get() === 'loopback' ? 'agent' : 'unavailable' };
}

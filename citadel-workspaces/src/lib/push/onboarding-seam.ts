/**
 * The push lane's implementation of onboarding's `subscribeToPush` seam
 * (lib/mobile-onboarding/lane-seams.ts), registered in main.tsx.
 *
 * Onboarding calls it from the person's tap. Notification permission is asked FIRST, inside that
 * tap, before anything is awaited or loaded: Safari grants the prompt only within the gesture.
 * Everything else (the session, the server, the subscription) loads after, from
 * onboarding-subscribe.ts, so the entry chunk carries only this.
 */
import type { PushSubscriptionOutcome } from '@/lib/mobile-onboarding/lane-seams';
import { browserPushSupport } from './browser-support';
import type { PushSupport } from './support';

export function subscribeToPushFromGesture(): Promise<PushSubscriptionOutcome> {
  const support: PushSupport = browserPushSupport();
  if (support.kind === 'denied') return Promise.resolve('denied');
  if (support.kind !== 'supported') return Promise.resolve('unsupported');
  const permission: Promise<NotificationPermission> = Notification.requestPermission();
  return import('./onboarding-subscribe').then((m: typeof import('./onboarding-subscribe')) => m.subscribeThisSession(permission));
}

/**
 * The interfaces the mobile lanes provide to onboarding, defined once, here.
 *
 * Onboarding asks for persistent storage as a step of its own but does not implement it: the
 * persistence lane implements `requestPersistentStorage`, the push lane `subscribeToPush` (asked
 * by lib/notification-ask/turn-on.ts), and whatever ships the in-page agent's worker bundle provides
 * `inPageAgent`. Each registers its implementation at start-up.
 *
 * Until one is registered, its step reports `unavailable` and onboarding moves past it. That
 * is an explicit state with its own row in the onboarding machine, not a default value: the
 * person is never shown a button that does nothing.
 */
import type { InPageAgent } from 'citadel-internal-service-wasm-client';

/** What asking the browser to keep this site's data came to. */
export type PersistentStorageOutcome = 'persisted' | 'refused' | 'unsupported';
export type RequestPersistentStorage = () => Promise<PersistentStorageOutcome>;

/** What asking to send notifications came to. */
export type PushSubscriptionOutcome = 'subscribed' | 'waits-for-sign-in' | 'denied' | 'unsupported';
export type SubscribeToPush = () => Promise<PushSubscriptionOutcome>;

/**
 * The in-page agent this build ships (`createInPageAgent`): what the worker transport needs, and
 * a standby over the same store for handover. Asked only when the worker is chosen, since making
 * it probes the browser's storage; every call answers with the same agent.
 */
export type InPageAgentSource = () => Promise<InPageAgent>;

export interface MobileLaneSeams {
  requestPersistentStorage: RequestPersistentStorage | null;
  subscribeToPush: SubscribeToPush | null;
  inPageAgent: InPageAgentSource | null;
}

const seams: MobileLaneSeams = { requestPersistentStorage: null, subscribeToPush: null, inPageAgent: null };

/** Register one lane's implementation. A second registration of the same seam is a wiring bug. */
export function provideMobileSeam<K extends keyof MobileLaneSeams>(key: K, value: NonNullable<MobileLaneSeams[K]>): void {
  if (seams[key] !== null) throw new Error(`mobile seam '${key}' was provided twice`);
  seams[key] = value;
}

export function mobileSeam<K extends keyof MobileLaneSeams>(key: K): MobileLaneSeams[K] {
  return seams[key];
}

/** Test seam: forget every registration. */
export function resetMobileSeamsForTests(): void {
  seams.requestPersistentStorage = null;
  seams.subscribeToPush = null;
  seams.inPageAgent = null;
}

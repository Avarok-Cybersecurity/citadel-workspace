/**
 * The interfaces the mobile lanes provide to onboarding, defined once, here.
 *
 * Onboarding asks for persistent storage and for notifications as steps of its own, but it
 * does not implement either: the persistence lane implements `requestPersistentStorage`, the
 * push lane `subscribeToPush`, and whatever ships the in-page agent's worker bundle provides
 * `InPageAgentProvision`, and the persistence lane's handover `handOverToInstalledAgent`. Each
 * registers its implementation at start-up.
 *
 * Until one is registered, its step reports `unavailable` and onboarding moves past it. That
 * is an explicit state with its own row in the onboarding machine, not a default value: the
 * person is never shown a button that does nothing.
 */
import type { AgentTransportConfig, InPageAgentConfig, WorkerLike } from 'citadel-internal-service-wasm-client';

/** The page's WebRTC host the agent's worker drives: required when `agent.webrtc` is `page_host`, else null. */
export type RtcPageHost = Extract<AgentTransportConfig, { kind: 'worker' }>['rtcPageHost'];

/** What asking the browser to keep this site's data came to. */
export type PersistentStorageOutcome = 'persisted' | 'refused' | 'unsupported';
export type RequestPersistentStorage = () => Promise<PersistentStorageOutcome>;

/** What asking to send notifications came to. */
export type PushSubscriptionOutcome = 'subscribed' | 'denied' | 'unsupported';
export type SubscribeToPush = () => Promise<PushSubscriptionOutcome>;

/** Everything the worker transport needs that only the build that ships the agent knows. */
export interface InPageAgentProvision {
  readonly createWorker: () => WorkerLike;
  readonly agent: InPageAgentConfig;
  readonly readyTimeoutMs: number;
  readonly rtcPageHost: RtcPageHost;
}

/**
 * Moves this page from the in-page agent to the installed one at `loopbackUrl`, which has just
 * answered: the persistence lane's handover, so that the two never both write.
 */
export type HandOverToInstalledAgent = (loopbackUrl: string) => Promise<void>;

export interface MobileLaneSeams {
  requestPersistentStorage: RequestPersistentStorage | null;
  subscribeToPush: SubscribeToPush | null;
  inPageAgent: InPageAgentProvision | null;
  handOverToInstalledAgent: HandOverToInstalledAgent | null;
}

const seams: MobileLaneSeams = { requestPersistentStorage: null, subscribeToPush: null, inPageAgent: null, handOverToInstalledAgent: null };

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
  seams.handOverToInstalledAgent = null;
}

/**
 * What this browser remembers about its push registrations (the decisions; lifecycle-idb.ts keeps
 * them in IndexedDB). An origin holds ONE PushSubscription, shared by every account and server this
 * browser registered it with, so turning push off for one of them unsubscribes the browser only
 * when no other still uses it; and a subscription the browser renewed (`pushsubscriptionchange`,
 * or none at all on iOS) is registered again at the next open, because its endpoint is not the
 * one the server was given.
 */

/** public/push-sw.js opens the same database, store and records; its test holds them equal. */
export const PUSH_LIFECYCLE_DB: 'citadel-push-lifecycle' = 'citadel-push-lifecycle';
export const PUSH_LIFECYCLE_STORE: 'lifecycle' = 'lifecycle';
/** The applicationServerKey the page subscribed with (Uint8Array): Firefox's event carries no old subscription. */
export const SERVER_KEY_RECORD: 'server-key' = 'server-key';
/** `true` once the worker renewed the subscription, until a page takes it. */
export const RESUBSCRIBED_RECORD: 'resubscribed' = 'resubscribed';
/** The page's `PushRegistration[]`. */
export const REGISTRATIONS_RECORD: 'registrations' = 'registrations';
/** What the worker posts to open windows when the subscription changed (lifecycle-message.ts). */
export { SUBSCRIPTION_CHANGED_MESSAGE_TYPE } from './lifecycle-message';

/**
 * One account's registration of this browser with its workspace server. The cid names both: a
 * cid is issued by its account's server, and the page reaches that server only through it
 * (push-server-port.ts asks by cid), so a (server, account) pair is one cid here.
 */
export interface PushRegistration {
  cid: bigint;
  /** The endpoint the server was given; null when it must be told again (the worker renewed the subscription). */
  endpoint: string | null;
  /** Signed out before the server could be told; unregistered at the account's next open, and uses nothing meanwhile. */
  leaving: boolean;
  /**
   * Turned on, and waiting for the next sign-in to finish (device-certificate.ts `SignInNeeded`).
   * `first`: the server was never told of this device; `again`: it was, for an earlier key or endpoint.
   */
  waits?: 'first' | 'again';
}

export type RegistrationsChange = (list: readonly PushRegistration[]) => readonly PushRegistration[];

export interface PushLifecycleStore {
  /** Applies `change` to the recorded registrations in one transaction; resolves to the result. */
  update(change: RegistrationsChange): Promise<readonly PushRegistration[]>;
  /** The applicationServerKey this browser subscribed with, for the worker to renew with. */
  rememberServerKey(key: Uint8Array): Promise<void>;
  /** Whether the worker renewed the subscription since this was last asked; asking clears it. */
  takeResubscribed(): Promise<boolean>;
}

export const unchanged: RegistrationsChange = (list: readonly PushRegistration[]): readonly PushRegistration[] => list;

export const registered = (cid: bigint, endpoint: string): RegistrationsChange =>
  (list: readonly PushRegistration[]): readonly PushRegistration[] => [...list.filter((r: PushRegistration): boolean => r.cid !== cid), { cid, endpoint, leaving: false }];

export const waitsForSignIn = (cid: bigint): RegistrationsChange =>
  (list: readonly PushRegistration[]): readonly PushRegistration[] => {
    const had: PushRegistration | null = recordOf(list, cid);
    const waits: 'first' | 'again' = had === null || had.waits === 'first' ? 'first' : 'again';
    return [...list.filter((r: PushRegistration): boolean => r.cid !== cid), { cid, endpoint: had?.endpoint ?? null, leaving: false, waits }];
  };

export const unregistered = (cid: bigint): RegistrationsChange =>
  (list: readonly PushRegistration[]): readonly PushRegistration[] => list.filter((r: PushRegistration): boolean => r.cid !== cid);

export const leaving = (cid: bigint): RegistrationsChange =>
  (list: readonly PushRegistration[]): readonly PushRegistration[] => list.map((r: PushRegistration): PushRegistration => (r.cid === cid ? { ...r, leaving: true } : r));

/** The worker renewed the subscription: every server must be told again, whatever the endpoint. */
export const everyServerToldAgain: RegistrationsChange = (list: readonly PushRegistration[]): readonly PushRegistration[] =>
  list.map((r: PushRegistration): PushRegistration => ({ ...r, endpoint: null }));

/** Whether any account still uses this browser's subscription; a leaving one does not. */
export const inUse = (list: readonly PushRegistration[]): boolean => list.some((r: PushRegistration): boolean => !r.leaving);

export const recordOf = (list: readonly PushRegistration[], cid: bigint): PushRegistration | null =>
  list.find((r: PushRegistration): boolean => r.cid === cid) ?? null;

export type ReconcileStep = 'not-registered' | 'unregister' | 'current' | 'register-again';

/** At an account's open: what its record and the browser's current endpoint (null: none) call for. */
export function reconcileStep(record: PushRegistration | null, endpoint: string | null): ReconcileStep {
  if (record === null) return 'not-registered';
  if (record.leaving) return 'unregister';
  return record.waits === undefined && endpoint !== null && record.endpoint === endpoint ? 'current' : 'register-again';
}

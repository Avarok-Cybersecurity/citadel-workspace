/**
 * What to do with a notification that arrives before this tab knows it is the session it names.
 *
 * Signing in, the agent and the server replay what the session missed (group messages, restored
 * groups, fired reminders), and the router hands each to the tab whose instance registered the
 * session's cid on ConnectSuccess. That tab does not yet ACT as the session: who it is (lib/p2p/
 * current-cid) settles only once the sign-in finishes, a storage write and a round trip later. A
 * handler that checked "is this mine?" on arrival answered no -- "I am nobody", or "I am the
 * account this tab showed before" -- and dropped it. Group messages have no history to fetch back
 * (group-transcript), so they were simply gone.
 *
 * So a notification for a session this tab has registered for, but does not yet act as, is HELD,
 * and released in arrival order once the tab is that session. Held for a bounded time: past it the
 * caller is told, rather than the notification vanishing.
 *
 * Pure: the registry, the clock and the delivery are the caller's (arrival-gate).
 */

/** Deliver now; hold until the tab is the session it names; or not this tab's, as before. */
export type ArrivalDecision = 'deliver' | 'hold' | 'not-ours';

/**
 * `addressedTo` null names no session (a proxied response, a fan-out): it waits only for the tab
 * to be someone. `ownsAddressed` is the router's own answer: the instance registry hands that cid
 * to this tab.
 */
export function arrivalDecision(addressedTo: bigint | null, self: bigint | null, ownsAddressed: boolean): ArrivalDecision {
  if (addressedTo === null) return self === null ? 'hold' : 'deliver';
  if (self !== null && self !== 0n && addressedTo === self) return 'deliver';
  return ownsAddressed ? 'hold' : 'not-ours';
}

export interface HeldArrival<T> {
  readonly item: T;
  readonly addressedTo: bigint | null;
  /** When it stops being held (ms, the caller's clock). */
  readonly until: number;
}

export interface HeldSplit<T> {
  readonly taken: readonly HeldArrival<T>[];
  readonly kept: readonly HeldArrival<T>[];
}

/** Those the tab, now `self`, may have: in arrival order. Nothing while it is nobody. */
export function releasedFor<T>(held: readonly HeldArrival<T>[], self: bigint | null): HeldSplit<T> {
  if (self === null) return { taken: [], kept: held };
  const mine = (h: HeldArrival<T>): boolean => h.addressedTo === null || h.addressedTo === self;
  return { taken: held.filter(mine), kept: held.filter((h: HeldArrival<T>): boolean => !mine(h)) };
}

/** Those held past their bound at `now`. */
export function expiredAt<T>(held: readonly HeldArrival<T>[], now: number): HeldSplit<T> {
  return {
    taken: held.filter((h: HeldArrival<T>): boolean => h.until <= now),
    kept: held.filter((h: HeldArrival<T>): boolean => h.until > now),
  };
}

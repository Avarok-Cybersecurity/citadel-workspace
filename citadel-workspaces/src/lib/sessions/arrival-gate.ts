/**
 * The shell around held-arrivals: one notification at a time, held ones released in order.
 *
 * Arrivals are handled in turn, never side by side. Who the tab is takes an await to learn, and two
 * arrivals deciding at once could deliver the newer before an older one is released; so each waits
 * for the one before, and every turn first hands over whatever is held for whom the tab now is.
 *
 * While anything is held, who the tab is is asked again every `recheckMs` (and whenever the caller
 * says it may have changed), so a release does not wait for the next arrival. Past `holdMs`, the
 * caller's `expired` hears of it.
 */
import { arrivalDecision, expiredAt, releasedFor, type ArrivalDecision, type HeldArrival, type HeldSplit } from './held-arrivals';

export interface GateClock {
  now(): number;
  /** Calls `tick` every `ms` until the returned stop is called. */
  every(ms: number, tick: () => void): () => void;
}

export interface ArrivalGateDeps<T, S> {
  /** Who this tab acts as now, or null while it is nobody. */
  readonly self: () => Promise<S | null>;
  readonly cidOf: (self: S) => bigint;
  /** The instance registry hands `cid` to this tab (the router's own rule). */
  readonly owns: (cid: bigint) => boolean;
  readonly deliver: (item: T, self: S) => Promise<void>;
  /** Not this tab's, as the handler decided before there was a gate. */
  readonly notOurs: (item: T) => void;
  /** Held past `holdMs`: handed over after the fact rather than lost without a word. */
  readonly expired: (items: readonly T[], addressedTo: bigint | null) => void;
  readonly holdMs: number;
  readonly recheckMs: number;
  readonly clock: GateClock;
  readonly report: (error: unknown) => void;
}

export interface ArrivalGate<T> {
  offer(item: T, addressedTo: bigint | null): void;
  /** Who the tab is may have changed: release what is now its own. */
  recheck(): void;
  /** Settles when every turn offered so far has run. */
  idle(): Promise<void>;
  /** The listener is gone: stop asking, and hold nothing for it. */
  stop(): void;
}

export function arrivalGate<T, S>(deps: ArrivalGateDeps<T, S>): ArrivalGate<T> {
  let held: readonly HeldArrival<T>[] = [];
  let chain: Promise<void> = Promise.resolve();
  let stopPolling: (() => void) | null = null;

  const turn = (step: () => Promise<void>): void => {
    chain = chain.then(step).catch(deps.report);
  };

  const deliverEach = async (items: readonly T[], self: S): Promise<void> => {
    for (const item of items) {
      try { await deps.deliver(item, self); } catch (error: unknown) { deps.report(error); }
    }
  };

  const settle = async (self: S | null): Promise<void> => {
    const released: HeldSplit<T> = releasedFor(held, self === null ? null : deps.cidOf(self));
    held = released.kept;
    if (self !== null) await deliverEach(released.taken.map((h: HeldArrival<T>): T => h.item), self);
    const expired: HeldSplit<T> = expiredAt(held, deps.clock.now());
    held = expired.kept;
    for (const addressedTo of new Set(expired.taken.map((h: HeldArrival<T>): bigint | null => h.addressedTo))) {
      deps.expired(expired.taken.filter((h: HeldArrival<T>): boolean => h.addressedTo === addressedTo).map((h: HeldArrival<T>): T => h.item), addressedTo);
    }
    if (held.length > 0 && stopPolling === null) stopPolling = deps.clock.every(deps.recheckMs, recheck);
    if (held.length === 0 && stopPolling !== null) { stopPolling(); stopPolling = null; }
  };

  function recheck(): void {
    turn(async (): Promise<void> => settle(await deps.self()));
  }

  return {
    offer(item: T, addressedTo: bigint | null): void {
      turn(async (): Promise<void> => {
        const self: S | null = await deps.self();
        await settle(self);
        const owns: boolean = addressedTo !== null && deps.owns(addressedTo);
        const decision: ArrivalDecision = arrivalDecision(addressedTo, self === null ? null : deps.cidOf(self), owns);
        if (decision === 'deliver' && self !== null) await deliverEach([item], self);
        else if (decision === 'not-ours') deps.notOurs(item);
        else {
          held = [...held, { item, addressedTo, until: deps.clock.now() + deps.holdMs }];
          await settle(self);
        }
      });
    },
    recheck,
    idle: (): Promise<void> => chain,
    stop(): void {
      stopPolling?.();
      stopPolling = null;
      held = [];
    },
  };
}

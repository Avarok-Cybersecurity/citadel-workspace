/**
 * An arrival gate wired to this browser: the instance registry, the wall clock, and a warning that
 * says how many notifications a sign-in outlasted.
 */
import { eventEmitter } from '@/lib/event-emitter';
import { instanceManager } from '@/lib/multi-instance/instance-manager';
import { arrivalGate, type ArrivalGate, type ArrivalGateDeps, type GateClock } from './arrival-gate';

/**
 * How long a sign-in may take to settle who the tab is: the stored-session write (bounded at 5 s,
 * session-management), the tab selection, and the session list round trip, with room to spare.
 */
const SIGN_IN_HOLD_MS: number = 15_000;
/** How often a tab holding something asks again who it is. */
const SIGN_IN_RECHECK_MS: number = 250;

const wallClock: GateClock = {
  now: (): number => Date.now(),
  every: (ms: number, tick: () => void): (() => void) => {
    const id: ReturnType<typeof setInterval> = setInterval(tick, ms);
    return (): void => clearInterval(id);
  },
};

/** The router's rule (route-by-cid): the registry hands this cid to this tab. */
function registryHandsToThisTab(cid: bigint): boolean {
  return instanceManager.cid === cid || instanceManager.findInstancesByCid(cid).includes(instanceManager.instanceId);
}

export interface BrowserGateParams<T, S> {
  /** Names the handler in the warning. */
  readonly label: string;
  readonly self: ArrivalGateDeps<T, S>['self'];
  readonly cidOf: ArrivalGateDeps<T, S>['cidOf'];
  readonly deliver: ArrivalGateDeps<T, S>['deliver'];
  readonly notOurs: ArrivalGateDeps<T, S>['notOurs'];
}

export function browserArrivalGate<T, S>(params: BrowserGateParams<T, S>): ArrivalGate<T> {
  const gate: ArrivalGate<T> = arrivalGate<T, S>({
    ...params,
    owns: registryHandsToThisTab,
    expired: (items: readonly T[], addressedTo: bigint | null): void => {
      console.warn(`[${params.label}] ${items.length} notification(s) for session ${String(addressedTo)} arrived while this tab was signing in, `
        + `and it did not become that session within ${SIGN_IN_HOLD_MS / 1000}s; handled as another session's.`);
      for (const item of items) params.notOurs(item);
    },
    holdMs: SIGN_IN_HOLD_MS,
    recheckMs: SIGN_IN_RECHECK_MS,
    clock: wallClock,
    report: (error: unknown): void => console.error(`[${params.label}] a held notification could not be handled`, error),
  });
  // The tab's session is set on ConnectSuccess (lib/p2p/current-cid reads it first).
  const unsubscribe: () => void = eventEmitter.on('instance:cid-changed', (): void => gate.recheck());
  return { ...gate, stop: (): void => { unsubscribe(); gate.stop(); } };
}

/**
 * The installed agent as this page's writer: its records copied into the browser's standby on a
 * schedule (the library's `startMirroring`), so the in-page agent can go on if it stops
 * (citadel-internal-service docs/AGENT-HANDOVER.md, "Agent to browser").
 *
 * Pure over its steps and clock (SBIO); the page's are websocket/page-mirror-steps.ts.
 */
import {
  leaseLapsesInMs, startMirroring,
  type HandoverPort, type MirrorResult, type MirrorTimer, type Mirroring, type StandbyAgent, type WriterLease,
} from 'citadel-internal-service-wasm-client';

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export interface MirrorSteps {
  /** From the transport config: the mirror interval must be shorter than the lease it renews. */
  readonly leaseTtlMs: number;
  readonly mirrorEveryMs: number;
  /** The page's timer, for the library's mirror schedule. */
  readonly timer: MirrorTimer;
  /** Each mirror's outcome, failures included: the next one tries again; the lease bounds the loss. */
  onMirror(result: MirrorResult): void;
  /** Mirroring stopped (a transport change, or the installed agent released): no outcome is due. */
  mirroringStopped(): void;
  /**
   * Calls `bound` whenever the page's client is on the installed agent again and `left` whenever
   * it leaves it (any transport change); returns what stops watching.
   */
  watchBinding(bound: () => void, left: () => void): () => void;
}

/** The installed agent as this page's writer, mirrored into the browser's standby. */
export interface InstalledAgentWriter {
  /** The browser's own agent over its store, following this writer. */
  readonly standby: HandoverPort;
  /** Whether a mirror schedule runs now: stopped on each transport change, again on re-binding. */
  mirroring(): boolean;
  /**
   * The installed agent is gone: stop mirroring, wait until its lease lapses, and end the
   * standby, so the in-page agent may start as the writer over the mirrored records.
   */
  release(clock: Clock): Promise<void>;
  /** Another tab leads from here on, and needs the browser's store: ends the standby at once. */
  letGo(): void;
}

/** `firstAfterMs`: 0 where no mirror has landed yet. `standby` is this page's to close. */
export function keepMirrored(
  installed: HandoverPort, standby: StandbyAgent, held: WriterLease, firstAfterMs: number, steps: MirrorSteps,
): InstalledAgentWriter {
  let lease: WriterLease = held;
  let schedule: Mirroring | null = null;
  let after: number = firstAfterMs;
  const stopMirroring = (): void => {
    if (schedule === null) return;
    schedule.stop();
    schedule = null;
    steps.mirroringStopped();
  };
  const mirror = (): void => {
    if (schedule !== null) return;
    // The installed agent through the page's client, whichever socket that is now: a re-bind after
    // a blip mirrors on the new one.
    schedule = startMirroring(installed, standby, { firstAfterMs: after, intervalMs: steps.mirrorEveryMs, leaseTtlMs: BigInt(steps.leaseTtlMs) },
      (result: MirrorResult): void => {
        if ('lease' in result) { lease = result.lease; after = steps.mirrorEveryMs; }
        steps.onMirror(result);
      }, steps.timer);
  };
  mirror();
  const unwatch: () => void = steps.watchBinding(mirror, stopMirroring);
  // Before the standby closes: a mirror into a closed standby would only fail.
  const stop = (): void => { unwatch(); stopMirroring(); };
  return {
    standby,
    mirroring: (): boolean => schedule !== null,
    release: async (clock: Clock): Promise<void> => {
      stop();
      await clock.sleep(leaseLapsesInMs(lease, clock.now()));
      standby.close('the installed agent is gone; the in-page agent takes over');
    },
    letGo: (): void => {
      stop();
      standby.close('another tab leads now, and keeps the copy');
    },
  };
}

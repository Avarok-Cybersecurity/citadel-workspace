/**
 * The installed agent as this page's writer: its records copied into the browser's standby on a
 * schedule (the library's `startMirroring`), so the in-page agent can go on if it stops
 * (citadel-internal-service docs/AGENT-HANDOVER.md, "Agent to browser").
 *
 * Pure over its steps and clock (SBIO); the page's are websocket/page-mirror-steps.ts.
 */
import {
  HandoverRefusedError, leaseLapsesInMs, startMirroring,
  type HandoverPort, type MirrorResult, type MirrorTimer, type Mirroring, type StandbyAgent, type WriterLease,
} from 'citadel-internal-service-wasm-client';
import type { SignInSteps } from './installed-agent-handover';
import { giveKeptSessionsBack, type KeptSessionsBack, type KeptSessionsGiven } from './kept-sessions-back';
import type { LeaseRecovered } from './lease-recovery';

/** The mirror was refused over a lease, not over a record or a lost socket. */
export function isLeaseHeldRefusal(error: unknown): boolean {
  return error instanceof HandoverRefusedError && error.reason === 'LeaseHeld';
}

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
  /** Each giving back of the kept sessions (keepMirrored), failures included. */
  onKeptSessionsBack(back: KeptSessionsBack): void;
  /** A mirror refused over the lease was answered with a recovery (lease-recovery.ts): how it went. */
  onLeaseRecovered(outcome: LeaseRecovered | { readonly kind: 'failed'; readonly error: unknown }): void;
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
   * Gives the browser's kept sessions back to the installed agent now, or joins the giving back
   * under way or owed (the agent is away), and resolves once it has: with no bound of its own
   * while the agent stays away, so a caller bounds it.
   */
  keptSessionsBack(): Promise<KeptSessionsBack>;
  /**
   * The giving back under way, or owed since the page lost the agent; null when nothing is owed.
   * While it is not null, a session the agent lacks may be on its way back.
   */
  returning(): Promise<KeptSessionsBack> | null;
  /**
   * The installed agent is gone: stop mirroring, wait until its lease lapses, and end the
   * standby, so the in-page agent may start as the writer over the mirrored records.
   */
  release(clock: Clock): Promise<void>;
  /** Another tab leads from here on, and needs the browser's store: ends the standby at once. */
  letGo(): void;
}

/**
 * Whether the agent may lack sessions the browser kept for it: `owed` after a page opened on an
 * agent that was the last writer (it may have restarted since), `nothing-owed` right after the
 * page gave it everything.
 */
export type KeptSessionsOwed = 'owed' | 'nothing-owed';

/**
 * `firstAfterMs`: 0 where no mirror has landed yet. `standby` is this page's to close. Each time
 * the page is bound to the agent again (a restart, or a blip), the kept sessions are given back
 * before the next mirror, so no mirror from an agent that lost them can reach the standby first.
 */
export function keepMirrored(
  installed: HandoverPort, standby: StandbyAgent, held: WriterLease, firstAfterMs: number, owed: KeptSessionsOwed, steps: MirrorSteps & SignInSteps,
): InstalledAgentWriter {
  let lease: WriterLease = held;
  let schedule: Mirroring | null = null;
  let after: number = firstAfterMs;
  let bound: boolean = true;
  let giving: Promise<KeptSessionsBack> | null = null;
  let owedBack: Deferred | null = owed === 'owed' ? deferred() : null;
  // Once per page: a refusal that outlives its recovery is said (onMirror), not answered in a loop.
  let recovery: 'untried' | 'running' | 'tried' = 'untried';
  const stopMirroring = (): void => {
    if (schedule === null) return;
    schedule.stop();
    schedule = null;
    steps.mirroringStopped();
  };
  const mirror = (): void => {
    if (schedule !== null || giving !== null || recovery === 'running' || !bound) return;
    // The installed agent through the page's client, whichever socket that is now: a re-bind after
    // a blip mirrors on the new one.
    schedule = startMirroring(installed, standby, { firstAfterMs: after, intervalMs: steps.mirrorEveryMs, leaseTtlMs: BigInt(steps.leaseTtlMs) },
      (result: MirrorResult): void => {
        if ('lease' in result) { lease = result.lease; after = steps.mirrorEveryMs; }
        steps.onMirror(result);
        if (!('lease' in result) && recovery === 'untried' && isLeaseHeldRefusal(result.error)) recoverLease();
      }, steps.timer);
  };
  // The standby knows a newer lease than the agent holds, and refuses every mirror until the agent
  // takes one above both: the page has it do so, then mirrors again at once.
  const recoverLease = (): void => {
    recovery = 'running';
    stopMirroring();
    void import('./lease-recovery').then((m: typeof import('./lease-recovery')): Promise<LeaseRecovered> => m.recoverRefusedLease(standby, installed, BigInt(steps.leaseTtlMs))).then(
      (recovered: LeaseRecovered): void => { lease = recovered.lease; steps.onLeaseRecovered(recovered); },
      (error: unknown): void => steps.onLeaseRecovered({ kind: 'failed', error }),
    ).then((): void => {
      recovery = 'tried';
      after = 0;
      mirror();
    });
  };
  const giveBack = (): Promise<KeptSessionsBack> => {
    if (giving !== null) return giving;
    stopMirroring();
    const owing: Deferred | null = owedBack;
    owedBack = null;
    giving = giveKeptSessionsBack(standby, installed, BigInt(steps.leaseTtlMs), steps.clock, steps.signInWithinMs).then(
      (given: KeptSessionsGiven): KeptSessionsBack => { if (given.lease !== null) lease = given.lease; return given.back; },
      (error: unknown): KeptSessionsBack => ({ kind: 'failed', error }),
    ).then((back: KeptSessionsBack): KeptSessionsBack => {
      giving = null;
      steps.onKeptSessionsBack(back);
      owing?.resolve(back);
      mirror();
      return back;
    });
    return giving;
  };
  const rebound = (): void => {
    bound = true;
    if (schedule === null && giving === null) void giveBack();
  };
  const left = (): void => {
    bound = false;
    stopMirroring();
    owedBack ??= deferred();
  };
  if (owedBack !== null) void giveBack();
  else mirror();
  const unwatch: () => void = steps.watchBinding(rebound, left);
  // Before the standby closes: a mirror into a closed standby would only fail.
  const stop = (): void => {
    unwatch();
    stopMirroring();
    owedBack?.resolve({ kind: 'no-browser-copy' });
    owedBack = null;
  };
  return {
    standby,
    mirroring: (): boolean => schedule !== null,
    keptSessionsBack: (): Promise<KeptSessionsBack> => giving ?? (bound ? giveBack() : (owedBack ??= deferred()).promise),
    returning: (): Promise<KeptSessionsBack> | null => giving ?? owedBack?.promise ?? null,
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

interface Deferred {
  readonly promise: Promise<KeptSessionsBack>;
  resolve(back: KeptSessionsBack): void;
}

function deferred(): Deferred {
  let resolve: (back: KeptSessionsBack) => void = (): void => undefined;
  const promise: Promise<KeptSessionsBack> = new Promise<KeptSessionsBack>((r: (back: KeptSessionsBack) => void): void => { resolve = r; });
  return { promise, resolve };
}

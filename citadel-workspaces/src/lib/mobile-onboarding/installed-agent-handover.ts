/**
 * This page moving from the in-page agent to the installed one that has just answered, and back
 * when it dies (citadel-internal-service docs/AGENT-HANDOVER.md), over the client library's
 * `handOverToInstalledAgent` and `startMirroring`.
 *
 * Pure over its steps and clock (SBIO): websocket/installed-agent-handover-wiring.ts hands in the
 * page's socket; the tests script the agents as the library's `HandoverPort`s.
 */
import {
  HandoverRefusedError, handOverToInstalledAgent, leaseLapsesInMs, startMirroring,
  type AccountRecordKey, type HandedOver, type HandoverPort, type HandoverRefusal, type InPageAgent,
  type InternalServiceResponse, type MirrorResult, type MirrorTimer, type Mirroring, type StandbyAgent, type WriterLease,
} from 'citadel-internal-service-wasm-client';

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

/** What following the installed agent takes; a handover needs it and more. */
export interface FollowSteps {
  /** The agent the page's client is bound to now: the in-page agent, then the installed one. */
  readonly boundAgent: HandoverPort;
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

export interface PageHandoverSteps extends FollowSteps {
  readonly inPage: InPageAgent;
  /** Closes the page's client and the in-page agent's worker with it. */
  endInPage(): Promise<void>;
  /** Opens the page's client on the installed agent. */
  bindInstalled(): Promise<void>;
  /** How long the installed agent may take to sign the moved sessions in before the page claims. */
  readonly signInWithinMs: number;
  readonly clock: Clock;
  /** Sessions the installed agent had not signed in within `signInWithinMs`. */
  notSignedIn(cids: readonly bigint[]): void;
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
}

const SIGN_IN_POLL_MS: number = 250;

/**
 * The installed agent took the records and the lease, and then the standby did not start or
 * follow: the installed agent is the writer, unmirrored, so the page stays with it.
 */
export class HandoverUnmirroredError extends Error {
  constructor(readonly failure: unknown) {
    super(`The Citadel Agent took over this browser's accounts, but they are not being copied back: ${failure instanceof Error ? failure.message : String(failure)}`);
    this.name = 'HandoverUnmirroredError';
  }
}

/** The sessions a handover moved: the installed agent signs each in after it answers the import. */
export function movedSessions(written: readonly AccountRecordKey[]): bigint[] {
  const cids: bigint[] = [];
  for (const key of written) if (typeof key === 'object' && 'KeptSession' in key) cids.push(key.KeptSession.cid);
  return cids;
}

/** Waits until the agent lists each of `cids` as signed in or signed out, or `withinMs` passes. */
async function untilSettled(agent: HandoverPort, cids: readonly bigint[], clock: Clock, withinMs: number): Promise<bigint[]> {
  const deadline: number = clock.now() + withinMs;
  for (;;) {
    const response: InternalServiceResponse = await agent.request({ GetSessions: { request_id: crypto.randomUUID() } });
    if (!('GetSessionsResponse' in response)) throw new Error(`expected GetSessionsResponse, got ${Object.keys(response).join(',')}`);
    const { sessions, signed_out } = response.GetSessionsResponse;
    const settled: Set<bigint> = new Set<bigint>([...sessions, ...signed_out].map((s: { cid: bigint }): bigint => BigInt(s.cid)));
    const waiting: bigint[] = cids.filter((cid: bigint): boolean => !settled.has(cid));
    if (waiting.length === 0 || clock.now() >= deadline) return waiting;
    await clock.sleep(SIGN_IN_POLL_MS);
  }
}

export async function handOverThisPage(steps: PageHandoverSteps): Promise<InstalledAgentWriter> {
  let imported: boolean = false;
  const started: { standby?: StandbyAgent } = {};
  const handed: HandedOver = await handOverToInstalledAgent({
    inPage: steps.boundAgent,
    endInPage: (): Promise<void> => steps.endInPage(),
    bindInstalled: async (): Promise<HandoverPort> => { await steps.bindInstalled(); return steps.boundAgent; },
    // The library asks for the standby only once the installed agent has imported and taken the lease.
    startStandby: async (): Promise<HandoverPort> => { imported = true; started.standby = await steps.inPage.startStandby(); return started.standby; },
    leaseTtlMs: BigInt(steps.leaseTtlMs),
  }).catch((error: unknown): never => { throw imported ? new HandoverUnmirroredError(error) : error; });
  if (started.standby === undefined) throw new Error('the handover ended without starting a standby');
  const late: bigint[] = await untilSettled(handed.installed, movedSessions(handed.written), steps.clock, steps.signInWithinMs);
  if (late.length > 0) steps.notSignedIn(late);
  return followInstalledAgent(steps, started.standby, handed.lease);
}

/**
 * Keeps `standby` current with the installed agent, which the page's client is on, until it is
 * released: after a handover, and in a page that opens with the installed agent already the writer.
 */
export function followInstalledAgent(steps: FollowSteps, standby: StandbyAgent, known: WriterLease | null): InstalledAgentWriter {
  let lease: WriterLease | null = known;
  let schedule: Mirroring | null = null;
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
    schedule = startMirroring(steps.boundAgent, standby, { intervalMs: steps.mirrorEveryMs, leaseTtlMs: BigInt(steps.leaseTtlMs) },
      (result: MirrorResult): void => { if ('lease' in result) lease = result.lease; steps.onMirror(result); }, steps.timer);
  };
  mirror();
  const unwatch: () => void = steps.watchBinding(mirror, stopMirroring);
  return {
    standby,
    mirroring: (): boolean => schedule !== null,
    release: async (clock: Clock): Promise<void> => {
      unwatch();
      // Before the standby closes: a mirror into a closed standby would only fail.
      stopMirroring();
      await clock.sleep(leaseLapsesInMs(lease, clock.now()));
      standby.close('the installed agent is gone; the in-page agent takes over');
    },
  };
}

/** What a person is told when a handover did not happen; the page is back on the in-page agent. */
export function handoverFailureText(error: unknown): string {
  const reason: HandoverRefusal | null = error instanceof HandoverRefusedError ? error.reason : null;
  switch (reason) {
    case 'TwoWriters':
    case 'VaultDiffers':
      return 'The Citadel Agent on this computer holds different account data from this browser, so nothing was moved. This browser keeps running your account.';
    case 'LeaseHeld':
      return 'The Citadel Agent on this computer is in use by another window. This browser keeps running your account.';
    case 'NotAPage':
    case 'NoLeaseToFollow':
      return 'The Citadel Agent on this computer did not accept this browser’s account. This browser keeps running it.';
    case 'Store':
      return 'Your account data could not be read or written while moving it to the Citadel Agent. This browser keeps running your account.';
    case null:
      return 'The Citadel Agent on this computer stopped answering while taking over. This browser keeps running your account.';
  }
}

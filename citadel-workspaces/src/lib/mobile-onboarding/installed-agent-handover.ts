/**
 * This page moving from the in-page agent to the installed one that has just answered, and back
 * when it dies (citadel-internal-service docs/AGENT-HANDOVER.md), over the client library's
 * `handOverToInstalledAgent` and `mirrorInstalledAgent`.
 *
 * Pure over its steps and clock (SBIO): websocket/installed-agent-handover-wiring.ts hands in the
 * page's socket; the tests script the agents as the library's `HandoverPort`s.
 */
import {
  HandoverRefusedError, handOverToInstalledAgent, leaseLapsesInMs, mirrorInstalledAgent,
  type AccountRecordKey, type HandedOver, type HandoverPort, type HandoverRefusal, type InPageAgent,
  type InternalServiceResponse, type StandbyAgent, type WriterLease,
} from 'citadel-internal-service-wasm-client';

export interface Clock {
  now(): number;
  sleep(ms: number): Promise<void>;
}

export interface PageHandoverSteps {
  readonly inPage: InPageAgent;
  /** The agent the page's client is bound to now: the in-page agent, then the installed one. */
  readonly boundAgent: HandoverPort;
  /** Closes the page's client and the in-page agent's worker with it. */
  endInPage(): Promise<void>;
  /** Opens the page's client on the installed agent. */
  bindInstalled(): Promise<void>;
  readonly leaseTtlMs: number;
  readonly mirrorEveryMs: number;
  /** How long the installed agent may take to sign the moved sessions in before the page claims. */
  readonly signInWithinMs: number;
  readonly clock: Clock;
  /** Runs `run` every `ms`; returns what stops it. */
  every(run: () => void, ms: number): () => void;
  /** A mirror that did not land: the next one tries again, and the lease bounds what is lost. */
  mirrorFailed(error: unknown): void;
  /** Sessions the installed agent had not signed in within `signInWithinMs`. */
  notSignedIn(cids: readonly bigint[]): void;
}

/** The installed agent as this page's writer, mirrored into the browser's standby. */
export interface InstalledAgentWriter {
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
  let standby: StandbyAgent | null = null;
  // The library asks for the standby only once the installed agent has imported and taken the lease.
  let imported: boolean = false;
  const ttl: bigint = BigInt(steps.leaseTtlMs);
  const handed: HandedOver = await handOverToInstalledAgent({
    inPage: steps.boundAgent,
    endInPage: (): Promise<void> => steps.endInPage(),
    bindInstalled: async (): Promise<HandoverPort> => { await steps.bindInstalled(); return steps.boundAgent; },
    startStandby: async (): Promise<HandoverPort> => { imported = true; standby = await steps.inPage.startStandby(); return standby; },
    leaseTtlMs: ttl,
  }).catch((error: unknown): never => { throw imported ? new HandoverUnmirroredError(error) : error; });
  const late: bigint[] = await untilSettled(handed.installed, movedSessions(handed.written), steps.clock, steps.signInWithinMs);
  if (late.length > 0) steps.notSignedIn(late);
  let lease: WriterLease = handed.lease;
  let inFlight: boolean = false;
  const stop: () => void = steps.every((): void => {
    // One at a time: a slow mirror is not overtaken by the next, which would export the same.
    if (inFlight) return;
    inFlight = true;
    mirrorInstalledAgent(handed.installed, handed.standby, ttl)
      .then((renewed: WriterLease): void => { lease = renewed; }, (error: unknown): void => steps.mirrorFailed(error))
      .finally((): void => { inFlight = false; });
  }, steps.mirrorEveryMs);
  return {
    release: async (clock: Clock): Promise<void> => {
      stop();
      await clock.sleep(leaseLapsesInMs(lease, clock.now()));
      (standby as StandbyAgent | null)?.close('the installed agent is gone; the in-page agent takes over');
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

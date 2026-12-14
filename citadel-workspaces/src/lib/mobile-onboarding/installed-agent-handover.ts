/**
 * This page moving from the in-page agent to the installed one that has just answered, and back
 * when it dies (citadel-internal-service docs/AGENT-HANDOVER.md), over the client library's
 * `handOverToInstalledAgent`; installed-agent-writer.ts keeps the browser's copy from then on.
 *
 * Pure over its steps and clock (SBIO): websocket/installed-agent-handover-wiring.ts hands in the
 * page's socket; the tests script the agents as the library's `HandoverPort`s.
 */
import {
  HandoverRefusedError, handOverToInstalledAgent,
  type AccountRecordKey, type HandedOver, type HandoverPort, type HandoverRefusal, type InPageAgent,
  type InternalServiceResponse, type PageValuesTaken, type StandbyAgent,
} from 'citadel-internal-service-wasm-client';
import { keepMirrored, type Clock, type InstalledAgentWriter, type MirrorSteps } from './installed-agent-writer';

/** The installed agent signs each session it was given in; the page claims them once it has. */
export interface SignInSteps {
  /** How long it may take before the page goes on regardless. */
  readonly signInWithinMs: number;
  readonly clock: Clock;
  /** Sessions it had not signed in by then. */
  notSignedIn(cids: readonly bigint[]): void;
}

export interface PageHandoverSteps extends MirrorSteps, SignInSteps {
  readonly inPage: InPageAgent;
  /** The agent the page's client is bound to now: the in-page agent, then the installed one. */
  readonly boundAgent: HandoverPort;
  /** Closes the page's client and the in-page agent's worker with it. */
  endInPage(): Promise<void>;
  /** Opens the page's client on the installed agent. */
  bindInstalled(): Promise<void>;
  /** Whether that agent reads the window's values, once it has greeted. */
  installedPageValues(): Promise<PageValuesTaken>;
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

/**
 * Waits for the sessions behind `written`. The accounts are the installed agent's by now, so an
 * agent that cannot be asked undoes nothing: its sessions are late ones.
 */
export async function untilSignedIn(agent: HandoverPort, written: readonly AccountRecordKey[], steps: SignInSteps): Promise<void> {
  const moved: bigint[] = movedSessions(written);
  const late: bigint[] = await untilSettled(agent, moved, steps.clock, steps.signInWithinMs).catch((): bigint[] => moved);
  if (late.length > 0) steps.notSignedIn(late);
}

export async function handOverThisPage(steps: PageHandoverSteps): Promise<InstalledAgentWriter> {
  let standby: StandbyAgent | null = null;
  // The library asks for the standby only once the installed agent has imported and taken the lease.
  let imported: boolean = false;
  const handed: HandedOver = await handOverToInstalledAgent({
    inPage: steps.boundAgent,
    endInPage: (): Promise<void> => steps.endInPage(),
    bindInstalled: async (): Promise<HandoverPort> => { await steps.bindInstalled(); return steps.boundAgent; },
    installedPageValues: (): Promise<PageValuesTaken> => steps.installedPageValues(),
    startStandby: async (): Promise<HandoverPort> => { imported = true; standby = await steps.inPage.startStandby(); return standby; },
    leaseTtlMs: BigInt(steps.leaseTtlMs),
  }).catch((error: unknown): never => {
    if (!imported) throw error;
    // Nothing copies into it, and while it runs no other tab's can.
    (standby as StandbyAgent | null)?.close('the first copy failed');
    throw new HandoverUnmirroredError(error);
  });
  await untilSignedIn(handed.installed, handed.written, steps);
  // Started above: the library answers only once it has. The compiler cannot see a closure assign.
  return keepMirrored(handed.installed, standby as unknown as StandbyAgent, handed.lease, steps.mirrorEveryMs, steps);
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

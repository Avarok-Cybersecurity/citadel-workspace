/**
 * The browser's copy of the installed agent's kept sessions, given back to it. That agent keeps
 * sessions and their resume credentials in memory alone (citadel-internal-service
 * docs/AGENT-HANDOVER.md §5), so after it restarts, for an update or any other reason, the
 * standby's mirrored copy is the only one left. Given back, the agent signs each in again with its
 * credential (kernel/handover/kernel_side.rs), as after a handover.
 *
 * Only kept sessions are asked of the standby and given: every other record it holds is the agent's
 * own, mirrored, and the agent keeps those on its disk. An import takes a kept session only where the agent holds
 * none (kernel/handover/manifest.rs `newer`), so giving back when nothing was lost writes nothing.
 *
 * Pure over its ports and clock (SBIO).
 */
import {
  exportKeptSessions, importAccountRecords,
  type AccountRecord, type AccountRecordKey, type AccountRecords, type AccountRecordsImported, type HandoverPort, type InternalServiceResponse, type WriterLease,
} from 'citadel-internal-service-wasm-client';
import type { Clock } from './installed-agent-writer';

/** What became of the sessions given back. Every list holds CIDs. */
export interface SessionsSettled {
  /** Signed in again: the agent holds them. */
  readonly held: readonly bigint[];
  /** Refused by their server, or their credential ran out: the person signs in again. */
  readonly signedOut: readonly bigint[];
  /** Neither, when the wait ended. */
  readonly late: readonly bigint[];
}

export type KeptSessionsBack =
  /** The browser's copy was given back; `given` were taken, and `settled` says what became of them. */
  | { readonly kind: 'given-back'; readonly given: readonly bigint[]; readonly settled: SessionsSettled }
  /** Giving back failed (the agent did not answer, or refused): `error`. */
  | { readonly kind: 'failed'; readonly error: unknown }
  /** This tab has no copy to give: it does not lead, or this browser kept none. */
  | { readonly kind: 'no-browser-copy' }
  /** The wait the caller set ended before the agent was back and had them. */
  | { readonly kind: 'not-back-in-time' };

/** The CIDs of `back` that did not come back: the ones to report. */
export function notRestored(back: KeptSessionsBack): readonly bigint[] {
  return back.kind === 'given-back' ? [...back.settled.signedOut, ...back.settled.late] : [];
}

const SETTLE_POLL_MS: number = 250;

/** The sessions among `written`: the installed agent signs each in after it answers the import. */
export function movedSessions(written: readonly AccountRecordKey[]): bigint[] {
  const cids: bigint[] = [];
  for (const key of written) if (typeof key === 'object' && 'KeptSession' in key) cids.push(key.KeptSession.cid);
  return cids;
}

/** The sessions `agent` holds now, and those it says are signed out. */
export async function sessionsOf(agent: HandoverPort): Promise<{ readonly live: ReadonlySet<bigint>; readonly out: ReadonlySet<bigint> }> {
  const response: InternalServiceResponse = await agent.request({ GetSessions: { request_id: crypto.randomUUID() } });
  if (!('GetSessionsResponse' in response)) throw new Error(`expected GetSessionsResponse, got ${Object.keys(response).join(',')}`);
  const { sessions, signed_out } = response.GetSessionsResponse;
  const inSet = (list: readonly { cid: bigint }[]): Set<bigint> => new Set<bigint>(list.map((s: { cid: bigint }): bigint => BigInt(s.cid)));
  return { live: inSet(sessions), out: inSet(signed_out) };
}

/** Asks `agent` until each of `cids` is signed in or signed out, or `withinMs` passes. */
export async function settledSessions(agent: HandoverPort, cids: readonly bigint[], clock: Clock, withinMs: number): Promise<SessionsSettled> {
  const deadline: number = clock.now() + withinMs;
  for (;;) {
    const { live, out } = await sessionsOf(agent);
    const settled: SessionsSettled = {
      held: cids.filter((cid: bigint): boolean => live.has(cid)),
      signedOut: cids.filter((cid: bigint): boolean => !live.has(cid) && out.has(cid)),
      late: cids.filter((cid: bigint): boolean => !live.has(cid) && !out.has(cid)),
    };
    if (settled.late.length === 0 || clock.now() >= deadline) return settled;
    await clock.sleep(SETTLE_POLL_MS);
  }
}

export interface KeptSessionsGiven {
  /** The lease the agent holds after taking them; null where there was nothing to give. */
  readonly lease: WriterLease | null;
  readonly back: Extract<KeptSessionsBack, { kind: 'given-back' }>;
}

/**
 * The standby's kept sessions into the installed agent, under a lease it takes above the one the
 * standby follows, and a wait of `signInWithinMs` for each it took to be signed in. Throws what
 * the agent refused or a failed request: the standby still has all of it.
 */
export async function giveKeptSessionsBack(
  standby: HandoverPort, installed: HandoverPort, leaseTtlMs: bigint, clock: Clock, signInWithinMs: number,
): Promise<KeptSessionsGiven> {
  return giveSessions(await exportKeptSessions(standby), installed, leaseTtlMs, clock, signInWithinMs);
}

/** The same with the sessions of `copy`, which may name no lease: a page's own (page-sessions.ts). */
export async function giveSessions(
  copy: AccountRecords, installed: HandoverPort, leaseTtlMs: bigint, clock: Clock, signInWithinMs: number,
): Promise<KeptSessionsGiven> {
  const kept: AccountRecord[] = copy.records.filter((r: AccountRecord): boolean => movedSessions([r.key]).length > 0 && r.bytes !== null);
  if (kept.length === 0) return { lease: null, back: { kind: 'given-back', given: [], settled: { held: [], signedOut: [], late: [] } } };
  const taken: AccountRecordsImported = await importAccountRecords(installed, { lease: copy.lease, records: kept }, { TakeLease: { ttl_ms: leaseTtlMs } }, 'predates-page-values');
  const given: bigint[] = movedSessions(taken.written);
  const settled: SessionsSettled = given.length === 0
    ? { held: [], signedOut: [], late: [] }
    : await settledSessions(installed, given, clock, signInWithinMs);
  return { lease: taken.lease, back: { kind: 'given-back', given, settled } };
}

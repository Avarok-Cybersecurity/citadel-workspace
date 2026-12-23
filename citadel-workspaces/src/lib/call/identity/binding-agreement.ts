/**
 * Both ends of a call's media are on one connection, or the call says they are not.
 *
 * Each agent opens a call's media on a connection to the peer, and a pair of agents can hold
 * more than one over time: a link dialled again, two dials that crossed. If the two agents
 * choose differently, each sends into a channel the other is not reading: both ends sending,
 * neither receiving, and nothing anywhere saying so. Neither agent can see it alone.
 *
 * The connection has one name that both agents share (`SessionBinding.peerConnection`). Each
 * window puts the name its own session is on into its heartbeat, and compares the one it
 * hears. Two heartbeats in a row that disagree make this end open its media again: the agent
 * confirms a session that is on the connection it reaches the peer by and rebuilds one that is
 * not. Three such re-opens per peer is the bound; past it the disagreement is counted as
 * unresolved and shown, and nothing more is tried.
 */
import type { CallManagerInternals } from '../call-manager-internals';
import { openSessionFor } from '../media-session-lifecycle';
import { callIdentity, type AgreementStanding, type CallIdentity } from './call-identity';

/** Heartbeats in a row that must disagree before anything is done: one can cross a re-open. */
export const DISAGREEMENTS_BEFORE_REOPEN: number = 2;
/** Re-opens per peer, per call. */
export const REOPEN_BOUND: number = 3;

/** What a re-open that fails is reported as. */
export const NO_COMMON_CONNECTION: string =
  'The two ends of this call could not settle on one connection. Try the call again.';

function standingOf(identity: CallIdentity, peer: bigint): AgreementStanding {
  let standing: AgreementStanding | undefined = identity.agreements.get(peer);
  if (!standing) {
    standing = { inARow: 0, reopens: 0, unresolved: false };
    identity.agreements.set(peer, standing);
  }
  return standing;
}

export type Agreement = 'agreed' | 'unknown' | 'disagreed' | 'reopen' | 'unresolved';

/**
 * What a heartbeat naming `theirs` means for the session with `peer`. Pure but for the count
 * it keeps: `reopen` is returned once per run of disagreements, and `unresolved` once the
 * bound is spent.
 */
export function judge(peer: bigint, theirs: unknown, identity: CallIdentity = callIdentity): Agreement {
  const ours: string | null = identity.bindingFor(peer)?.peerConnection ?? null;
  // Either end not saying (an older page or agent, or no session yet) is not a disagreement.
  if (typeof theirs !== 'string' || ours === null) return 'unknown';
  const standing: AgreementStanding = standingOf(identity, peer);
  if (theirs === ours) {
    standing.inARow = 0;
    return 'agreed';
  }
  identity.count('binding_mismatch');
  standing.inARow += 1;
  if (standing.inARow < DISAGREEMENTS_BEFORE_REOPEN) return 'disagreed';
  standing.inARow = 0;
  if (standing.reopens >= REOPEN_BOUND) {
    if (!standing.unresolved) identity.count('binding_unresolved');
    standing.unresolved = true;
    return 'unresolved';
  }
  standing.reopens += 1;
  return 'reopen';
}

/** The heartbeat's side effect: this end opens its media with `peer` again when `judge` says so. */
export async function heardPeerConnection(m: CallManagerInternals, peer: bigint, theirs: unknown): Promise<void> {
  if (judge(peer, theirs) !== 'reopen' || !m.openSessions.has(peer)) return;
  m.openSessions.delete(peer);
  // Its own session, opened again: nothing is taken from another window.
  await openSessionFor(m, peer, NO_COMMON_CONNECTION, false);
}

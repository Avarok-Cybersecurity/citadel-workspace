/**
 * Both ends of a call's media are on one connection, or the call does something about it (P4).
 *
 * Two agents that opened a call's media on different connections each send into a channel the
 * other is not reading: both sending, neither receiving, and nothing anywhere said so. Each
 * window now names the connection its session is on in its heartbeat, compares the one it
 * hears, and opens its media again when they keep differing.
 *
 * Controls: heartbeats naming the SAME connection, or none, re-open nothing. Removing
 * `heardPeerConnection` from the heartbeat case fails "opens its media again".
 */
import { describe, it, expect } from 'vitest';
import { callIdentity, CallIdentity, readBinding } from '../call-identity';
import { DISAGREEMENTS_BEFORE_REOPEN, judge, REOPEN_BOUND } from '../binding-agreement';
import { stamped } from '../outgoing-stamp';
import { accept, CALL, harness, ME, PEER, ringingOut, type Harness } from './call-harness';
import type { CallSignalPayload } from '@/types/p2p-commands';

const OURS: string = '000000000000000000000000000000aa';
const THEIRS: string = '000000000000000000000000000000bb';

function beat(connection?: string): CallSignalPayload {
  const base: CallSignalPayload = { kind: 'CallHeartbeat', call_id: CALL };
  return connection === undefined ? base : { ...base, peer_connection: connection };
}

async function inCallOn(connection: string): Promise<Harness> {
  const h: Harness = harness();
  await ringingOut(h);
  await h.manager.handleSignal(PEER, 'peer', accept(), ME);
  // As the transport does when the agent answers this tab's open.
  callIdentity.bound(PEER, { peerConnection: connection, generation: 1n });
  h.openSession.mockClear();
  return h;
}

describe('a heartbeat naming the connection the peer is on', () => {
  it('opens this end\'s media again once it has differed twice running', async () => {
    const h: Harness = await inCallOn(OURS);
    const before: number = callIdentity.counted('binding_mismatch');
    await h.manager.handleSignal(PEER, 'peer', beat(THEIRS), ME);
    expect(h.openSession).not.toHaveBeenCalled();
    await h.manager.handleSignal(PEER, 'peer', beat(THEIRS), ME);
    // Its own session, opened again: not taken from any window.
    expect(h.openSession).toHaveBeenCalledWith(PEER, { takeOver: false, callId: CALL });
    expect(callIdentity.counted('binding_mismatch')).toBe(before + DISAGREEMENTS_BEFORE_REOPEN);
    await h.manager.end('hangup');
  });

  it('re-opens nothing while the two agree, or while either does not say', async () => {
    const h: Harness = await inCallOn(OURS);
    for (let i: number = 0; i < 4; i += 1) await h.manager.handleSignal(PEER, 'peer', beat(OURS), ME);
    for (let i: number = 0; i < 4; i += 1) await h.manager.handleSignal(PEER, 'peer', beat(), ME);
    expect(h.openSession).not.toHaveBeenCalled();
    await h.manager.end('hangup');
  });
});

describe('the comparison', () => {
  it('is bounded, and says when the bound is spent', () => {
    const identity: CallIdentity = new CallIdentity('w');
    identity.bound(PEER, { peerConnection: OURS, generation: 1n });
    const verdicts: string[] = [];
    for (let i: number = 0; i < DISAGREEMENTS_BEFORE_REOPEN * (REOPEN_BOUND + 2); i += 1) verdicts.push(judge(PEER, THEIRS, identity));
    expect(verdicts.filter((v: string): boolean => v === 'reopen')).toHaveLength(REOPEN_BOUND);
    expect(verdicts.at(-1)).toBe('unresolved');
    expect(identity.counted('binding_unresolved')).toBe(1);
  });

  it('starts over when the two agree again', () => {
    const identity: CallIdentity = new CallIdentity('w');
    identity.bound(PEER, { peerConnection: OURS, generation: 1n });
    expect(judge(PEER, THEIRS, identity)).toBe('disagreed');
    expect(judge(PEER, OURS, identity)).toBe('agreed');
    expect(judge(PEER, THEIRS, identity)).toBe('disagreed');
  });

  it('has nothing to compare before this tab has a session, or from a peer that names none', () => {
    const identity: CallIdentity = new CallIdentity('w');
    expect(judge(PEER, THEIRS, identity)).toBe('unknown');
    identity.bound(PEER, { peerConnection: null, generation: 1n });
    expect(judge(PEER, THEIRS, identity)).toBe('unknown');
    expect(identity.counted('binding_mismatch')).toBe(0);
  });
});

describe('a heartbeat this tab sends', () => {
  it('names the connection its session with that peer is on, and nothing when it has none', () => {
    const identity: CallIdentity = new CallIdentity('w');
    expect(stamped(PEER, beat(), identity)).not.toHaveProperty('peer_connection');
    identity.bound(PEER, { peerConnection: OURS, generation: 3n });
    expect(stamped(PEER, beat(), identity)).toMatchObject({ peer_connection: OURS });
    expect(stamped(99n, beat(), identity)).not.toHaveProperty('peer_connection');
  });
});

describe('a binding off the socket', () => {
  it('is read whatever number type the generation arrives as, and refused when malformed', () => {
    expect(readBinding({ peer_connection: OURS, generation: 4n })).toEqual({ peerConnection: OURS, generation: 4n });
    expect(readBinding({ peer_connection: null, generation: 4 })).toEqual({ peerConnection: null, generation: 4n });
    expect(readBinding({ peer_connection: 7, generation: 4n })).toBeNull();
    expect(readBinding({ peer_connection: OURS })).toBeNull();
    expect(readBinding(undefined)).toBeNull();
  });
});

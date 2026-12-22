/**
 * The health readout's arithmetic and its words: counts become rates per direction, a peer's
 * heartbeat report becomes "they receive", and each failing direction gets one plain sentence.
 * Pure modules, no stand-ins: the stats, the hints and the redacted diagnostics text.
 */
import { describe, it, expect } from 'vitest';
import { CallMediaStats, type PeerHealth } from '../call-media-stats';
import { CALL_SILENCE_RULE } from '../silent-audio';
import { type MuteStates, healthHints } from '../call-health-hints';
import { diagnosticsText } from '../call-diagnostics-text';
import type { CallHealthReading } from '../call-health';
import { readPeerMediaReport } from '@/types/call-signals';
import { CALL_KIND_AUDIO, CALL_KIND_VIDEO } from '@/types/p2p-commands';

const BOB: bigint = 12345678901234n;
const NOBODY_MUTED: MuteStates = { peerMuted: (): boolean => false };

function reading(stats: CallMediaStats, at: number, playback: 'playing' | 'blocked' = 'playing'): CallHealthReading {
  return { at, snapshot: stats.snapshot(at), playback: new Map([[BOB, playback]]), carrier: { leader: true, session: 1n }, videoCodec: 'vp09.00.31.08', audioRoute: 'track-processor', microphone: null } as unknown as CallHealthReading;
}

/** A rate needs two readings of a peer: the first one the readout sees, then one a second later. */
function twoReadings(stats: CallMediaStats, send: { audio: number; video: number }, receive: { audio: number; decoded: number }): void {
  second(stats, send, receive);
  stats.snapshot(0);
  second(stats, send, receive);
}

function second(stats: CallMediaStats, send: { audio: number; video: number }, receive: { audio: number; decoded: number }): void {
  for (let i: number = 0; i < send.audio; i += 1) stats.frameSent(BOB, CALL_KIND_AUDIO);
  for (let i: number = 0; i < send.video; i += 1) stats.frameSent(BOB, CALL_KIND_VIDEO);
  for (let i: number = 0; i < receive.audio; i += 1) stats.frameReceived(BOB, CALL_KIND_AUDIO);
  for (let i: number = 0; i < receive.decoded; i += 1) stats.audioDecoded(BOB, null, 0);
}

describe('the call health readout', () => {
  it('turns counts into rates for each direction, with the peer\'s word on ours', () => {
    const stats: CallMediaStats = new CallMediaStats(CALL_SILENCE_RULE);
    twoReadings(stats, { audio: 50, video: 30 }, { audio: 50, decoded: 50 });
    stats.peerReported(BOB, { sent: { audio: 0, video: 0 }, received: { audio: 0, video: 0 }, playback: 'playing' }, 0);
    stats.peerReported(BOB, { sent: { audio: 50, video: 30 }, received: { audio: 0, video: 30 }, playback: 'playing' }, 1000);
    const bob: PeerHealth = stats.snapshot(1000).peers[0];
    expect(bob.sent).toEqual({ audio: 50, video: 30 });
    expect(bob.received.audio).toBe(50);
    expect(bob.decodedAudio).toBe(50);
    expect(bob.theyReceive).toEqual({ audio: 0, video: 30 });
  });

  it('says when our sound leaves and the peer receives none of it', () => {
    const stats: CallMediaStats = new CallMediaStats(CALL_SILENCE_RULE);
    twoReadings(stats, { audio: 50, video: 30 }, { audio: 50, decoded: 50 });
    stats.peerReported(BOB, { sent: { audio: 0, video: 0 }, received: { audio: 0, video: 0 }, playback: 'playing' }, 0);
    stats.peerReported(BOB, { sent: { audio: 50, video: 0 }, received: { audio: 0, video: 30 }, playback: 'playing' }, 1000);
    const hints: string[] = healthHints(reading(stats, 1000), (): string => 'bob', NOBODY_MUTED).map((h) => h.text);
    expect(hints).toEqual([expect.stringContaining("bob's app receives none of it")]);
  });

  it('says when their sound arrives but is not decoded, and when it is not played', () => {
    const undecoded: CallMediaStats = new CallMediaStats(CALL_SILENCE_RULE);
    twoReadings(undecoded, { audio: 0, video: 0 }, { audio: 50, decoded: 0 });
    undecoded.audioDecodeFailed(BOB, 'EncodingError: bad');
    expect(healthHints(reading(undecoded, 1000), (): string => 'bob', NOBODY_MUTED)[0].text).toContain('cannot be decoded (EncodingError: bad)');

    const blocked: CallMediaStats = new CallMediaStats(CALL_SILENCE_RULE);
    twoReadings(blocked, { audio: 0, video: 0 }, { audio: 50, decoded: 50 });
    expect(healthHints(reading(blocked, 1000, 'blocked'), (): string => 'bob', NOBODY_MUTED)[0].text).toContain('not playing it (blocked)');
  });

  it('copies a report that names nobody and carries no address', () => {
    const stats: CallMediaStats = new CallMediaStats(CALL_SILENCE_RULE);
    twoReadings(stats, { audio: 50, video: 30 }, { audio: 50, decoded: 50 });
    const text: string = diagnosticsText(reading(stats, 1000), NOBODY_MUTED, 'Chrome', (): string[] => []);
    expect(text).not.toContain(BOB.toString());
    expect(text).not.toContain('bob');
    expect(text).toMatch(/peer 1/);
    expect(text).toContain('sound decoded: 50/s');
  });

  it('reads a peer report only when every count is a whole number and the playback is known', () => {
    expect(readPeerMediaReport({ sent: { audio: 1, video: 2 }, received: { audio: 3, video: 4 }, playback: 'playing' })).not.toBeNull();
    expect(readPeerMediaReport({ sent: { audio: -1, video: 2 }, received: { audio: 3, video: 4 }, playback: 'playing' })).toBeNull();
    expect(readPeerMediaReport({ sent: { audio: 1, video: 2 }, received: { audio: 3, video: 4 }, playback: 'loud' })).toBeNull();
    expect(readPeerMediaReport(undefined)).toBeNull();
  });
});

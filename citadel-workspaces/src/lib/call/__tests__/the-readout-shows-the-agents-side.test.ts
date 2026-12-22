/**
 * What the agent did with a call's leg, in the diagnostics a person copies.
 *
 * "We send 50/s" is counted before the frame reaches the agent, so alone it cannot say whether
 * anything left. The readout now carries the agent's side next to it: how many times the media
 * session was opened and how long ago, the gaps it reported in the peer's stream, and the frames
 * it refused. Pure: counters in, text out, the clock passed in.
 */
import { describe, it, expect } from 'vitest';
import { CallMediaStats, type HealthSnapshot, type PeerHealth } from '../call-media-stats';
import { diagnosticsText } from '../call-diagnostics-text';
import { CALL_SILENCE_RULE } from '../silent-audio';
import type { CallHealthReading } from '../call-health';
import { CALL_KIND_AUDIO } from '@/types/p2p-commands';

const BOB: bigint = 2n;

function textOf(snapshot: HealthSnapshot, at: number): string {
  const reading: CallHealthReading = {
    at, snapshot, playback: new Map(), carrier: { leader: true, session: 1n }, videoCodec: null, audioRoute: 'track-transforms', microphone: null,
  };
  return diagnosticsText(reading, { peerMuted: (): boolean => false }, 'Chrome 159', (): string[] => []);
}

describe('the agent\'s side of a leg in the readout', () => {
  it('counts session opens with the time of the last, gaps and refused frames, per peer', () => {
    const stats: CallMediaStats = new CallMediaStats(CALL_SILENCE_RULE);
    stats.sessionOpened(BOB, 1_000);
    stats.sessionOpened(BOB, 61_000);
    stats.gapReported(BOB);
    stats.gapReported(BOB);
    stats.gapReported(BOB);
    stats.frameSent(BOB, CALL_KIND_AUDIO);
    stats.sendRefused(BOB, 'no media session with this peer; open one before sending frames');

    const bob: PeerHealth = stats.snapshot(75_000).peers[0];
    expect(bob.sessionOpens).toBe(2);
    expect(bob.lastSessionOpenAt).toBe(61_000);
    expect(bob.gaps).toBe(3);
    expect(bob.sendRefusals).toBe(1);
    expect(bob.lastSendRefusal).toContain('no media session');
  });

  it('prints them on the peer\'s own line', () => {
    const stats: CallMediaStats = new CallMediaStats(CALL_SILENCE_RULE);
    stats.sessionOpened(BOB, 1_000);
    stats.sessionOpened(BOB, 61_000);
    stats.gapReported(BOB);
    stats.sendRefused(BOB, 'no media session with this peer; open one before sending frames');
    stats.sendRefused(BOB, 'no media session with this peer; open one before sending frames');

    expect(textOf(stats.snapshot(75_000), 75_000)).toContain(
      '  media session: opened 2 times, last 14 s ago; gaps reported: 1; frames refused by the agent: 2 (last: no media session with this peer; open one before sending frames)',
    );
  });

  it('says a healthy leg plainly: opened once, nothing refused', () => {
    const stats: CallMediaStats = new CallMediaStats(CALL_SILENCE_RULE);
    stats.sessionOpened(BOB, 1_000);
    expect(textOf(stats.snapshot(4_000), 4_000)).toContain('  media session: opened 1 time, last 3 s ago; gaps reported: 0; frames refused by the agent: 0');
  });

  it('forgets a peer who left', () => {
    const stats: CallMediaStats = new CallMediaStats(CALL_SILENCE_RULE);
    stats.sessionOpened(BOB, 1_000);
    stats.sendRefused(BOB, 'refused');
    stats.gapReported(BOB);
    stats.forget(BOB);
    expect(stats.snapshot(2_000).peers).toEqual([]);
  });
});

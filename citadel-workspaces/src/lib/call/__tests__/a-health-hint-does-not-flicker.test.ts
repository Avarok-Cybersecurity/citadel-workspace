/**
 * Health hints hold across readings (steady-hints.ts): one second's jitter in a rate cannot flash
 * a banner on and off. Run end to end through the real stats and hint rules, so the reported case
 * -- "X's app sends sound, but none of it reaches this device" from one empty second while fifty a
 * second arrive -- is the input, not a hand-built hint.
 */
import { describe, it, expect } from 'vitest';
import { CallMediaStats } from '../call-media-stats';
import { CALL_SILENCE_RULE } from '../silent-audio';
import { type MuteStates, healthHints, type HealthHint } from '../call-health-hints';
import { HINT_HYSTERESIS, NO_STEADY_HINTS, nextSteadyHints, type SteadyHints } from '../steady-hints';
import type { CallHealthReading } from '../call-health';
import { CALL_KIND_AUDIO } from '@/types/p2p-commands';

const BOB: bigint = 7n;
const NOBODY_MUTED: MuteStates = { peerMuted: (): boolean => false };

/** One second of a call in which Bob's app reports sending fifty frames; `arrived` of them reach us. */
class Call {
  private readonly stats: CallMediaStats = new CallMediaStats(CALL_SILENCE_RULE);
  private at: number = 0;
  private theySent: number = 0;
  private steady: SteadyHints = NO_STEADY_HINTS;

  second(arrived: number): HealthHint[] {
    this.at += 1000;
    this.theySent += 50;
    for (let i: number = 0; i < arrived; i += 1) {
      this.stats.frameReceived(BOB, CALL_KIND_AUDIO, 0);
      this.stats.audioDecoded(BOB, 0.05, this.at);
    }
    this.stats.peerReported(BOB, { sent: { audio: this.theySent, video: 0 }, received: { audio: 0, video: 0 }, playback: 'playing' }, this.at);
    const reading: CallHealthReading = { at: this.at, snapshot: this.stats.snapshot(this.at), playback: new Map([[BOB, 'playing']]),
      carrier: { leader: true, session: 1n }, videoCodec: null, audioRoute: 'track-transforms', microphone: null, micDelivery: null };
    this.steady = nextSteadyHints(this.steady, healthHints(reading, (): string => 'bob', NOBODY_MUTED), HINT_HYSTERESIS);
    return this.steady.shown;
  }
}

const RECEIVES_NONE: string = "bob's app sends sound, but none of it reaches this device.";

describe('a health hint', () => {
  it('never shows for alternating good and bad seconds', () => {
    const call: Call = new Call();
    call.second(50);
    for (let i: number = 0; i < 30; i += 1) {
      expect(call.second(0)).toEqual([]);
      expect(call.second(50)).toEqual([]);
    }
  });

  it('never shows for runs of bad seconds shorter than the appear count', () => {
    const call: Call = new Call();
    call.second(50);
    for (let i: number = 0; i < 10; i += 1) {
      for (let bad: number = 0; bad < HINT_HYSTERESIS.appearAfter - 1; bad += 1) expect(call.second(0)).toEqual([]);
      expect(call.second(50)).toEqual([]);
    }
  });

  it('shows once the fault has held for the appear count', () => {
    const call: Call = new Call();
    call.second(50);
    for (let bad: number = 1; bad < HINT_HYSTERESIS.appearAfter; bad += 1) expect(call.second(0)).toEqual([]);
    expect(call.second(0).map((h: HealthHint) => h.text)).toEqual([RECEIVES_NONE]);
  });

  it('stays through a single good second once shown, and goes after the clear count', () => {
    const call: Call = new Call();
    call.second(50);
    for (let bad: number = 0; bad < HINT_HYSTERESIS.appearAfter; bad += 1) call.second(0);
    expect(call.second(50)).toHaveLength(1);
    expect(call.second(0)).toHaveLength(1);
    for (let good: number = 1; good < HINT_HYSTERESIS.clearAfter; good += 1) expect(call.second(50)).toHaveLength(1);
    expect(call.second(50)).toEqual([]);
  });
});

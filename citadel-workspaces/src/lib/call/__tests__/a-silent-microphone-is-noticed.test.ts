/**
 * The silence rule (silent-audio.ts): a stream whose every block stays at or near zero for a
 * sustained window is silent; a pause, a mute this app applied, or a stream that stopped is not.
 * Pure: the blocks are levels and times, at the 20 ms cadence a microphone delivers them.
 */
import { describe, it, expect } from 'vitest';
import { CALL_SILENCE_RULE, NO_SILENCE_WATCHED, isSustainedSilence, observeLevel, type SilenceWatch } from '../silent-audio';
import { CallMediaStats, type MicFormat } from '../call-media-stats';
import { SILENT_MICROPHONE_TEXT, healthHints, type HealthHint } from '../call-health-hints';
import { diagnosticsText } from '../call-diagnostics-text';
import type { CallHealthReading } from '../call-health';
import { CALL_KIND_AUDIO } from '@/types/p2p-commands';

const BLOCK_MS: number = 20;
/** A live microphone in a quiet room, after noise suppression: about -60 dBFS. */
const ROOM: number = 0.001;
/** Measured in Chromium 159: a working microphone after noise suppression has a median block RMS of 4.4e-4. Ten times quieter: */
const SUPPRESSED_ROOM_LOW: number = 0.000044;
/** Measured: the median block RMS of a stereo device whose channels cancel when summed. */
const PHASE_CANCELLED: number = 8e-7;
const SPEECH: number = 0.08;
const ZERO: number = 0;

interface Run { watch: SilenceWatch; at: number }

/** `ms` of blocks at `level`, starting where `run` left off. */
function feed(run: Run, level: number, ms: number, muted: boolean = false): Run {
  let { watch, at } = run;
  for (let t: number = 0; t < ms; t += BLOCK_MS) {
    at += BLOCK_MS;
    watch = observeLevel(watch, level, at, muted, CALL_SILENCE_RULE);
  }
  return { watch, at };
}

const silent = (run: Run): boolean => isSustainedSilence(run.watch, run.at, CALL_SILENCE_RULE);
const START: Run = { watch: NO_SILENCE_WATCHED, at: 0 };

describe('a silent microphone', () => {
  it('is silent once zeros have lasted the whole window, and not a block before', () => {
    const almost: Run = feed(START, ZERO, CALL_SILENCE_RULE.sustainedMs - BLOCK_MS);
    expect(silent(almost)).toBe(false);
    expect(silent(feed(almost, ZERO, 2 * BLOCK_MS))).toBe(true);
  });

  it('counts levels just under the threshold as silence: "near zero", not only exact zero', () => {
    expect(silent(feed(START, CALL_SILENCE_RULE.silentBelowRms / 2, CALL_SILENCE_RULE.sustainedMs + BLOCK_MS))).toBe(true);
  });

  it('is not silent through pauses between sentences, even pauses of digital silence', () => {
    let run: Run = START;
    for (let sentence: number = 0; sentence < 10; sentence += 1) {
      run = feed(run, SPEECH, 2_000);
      run = feed(run, ZERO, CALL_SILENCE_RULE.sustainedMs - 1_000);
      expect(silent(run)).toBe(false);
    }
  });

  it('is not silent for a quiet room: a live microphone never reaches zero', () => {
    expect(silent(feed(START, ROOM, 60_000))).toBe(false);
  });

  it('is not silent for a quiet room after noise suppression, an order of magnitude below its median', () => {
    expect(silent(feed(START, SUPPRESSED_ROOM_LOW, 60_000))).toBe(false);
  });

  it('is silent for a phase-cancelled stereo device: almost, but not exactly, zero', () => {
    expect(silent(feed(START, PHASE_CANCELLED, CALL_SILENCE_RULE.sustainedMs + BLOCK_MS))).toBe(true);
  });

  it('is not silent while this app has muted it, however long', () => {
    expect(silent(feed(START, ZERO, 60_000, true))).toBe(false);
  });

  it('does not carry the muted zeros across an unmute', () => {
    const unmuted: Run = feed(feed(START, ZERO, 60_000, true), ZERO, 1_000);
    expect(silent(unmuted)).toBe(false);
    expect(silent(feed(unmuted, ZERO, CALL_SILENCE_RULE.sustainedMs))).toBe(true);
  });

  it('recovers on the first block of sound', () => {
    const quiet: Run = feed(START, ZERO, 10_000);
    expect(silent(quiet)).toBe(true);
    expect(silent(feed(quiet, SPEECH, BLOCK_MS))).toBe(false);
  });

  it('gives no verdict once blocks stop arriving: a stopped stream is another fault', () => {
    const quiet: Run = feed(START, ZERO, 10_000);
    expect(isSustainedSilence(quiet.watch, quiet.at + CALL_SILENCE_RULE.staleAfterMs + 1, CALL_SILENCE_RULE)).toBe(false);
  });

  it('gives no verdict before the first block', () => {
    expect(isSustainedSilence(NO_SILENCE_WATCHED, 60_000, CALL_SILENCE_RULE)).toBe(false);
  });
});

/** Through the real stats and hint rules: what the readout says to each end. */
describe('the call health readout', () => {
  const BOB: bigint = 9n;
  const at = (stats: CallMediaStats, ms: number, peerMuted: boolean = false): HealthHint[] => {
    const reading: CallHealthReading = { at: ms, snapshot: stats.snapshot(ms), playback: new Map([[BOB, 'playing']]),
      carrier: { leader: true, session: 1n }, videoCodec: null, audioRoute: 'track-transforms', microphone: null, micDelivery: null };
    return healthHints(reading, (): string => 'bob', { peerMuted: (): boolean => peerMuted });
  };
  const FORMAT: MicFormat = { sampleRate: 48_000, channels: 1 };
  /** `ms` of microphone blocks at `level`; of Bob's decoded sound at `bobLevel`, with frames flowing both ways. */
  function seconds(stats: CallMediaStats, from: number, ms: number, level: number, appMuted: boolean, bobLevel: number): number {
    for (let t: number = from + BLOCK_MS; t <= from + ms; t += BLOCK_MS) {
      stats.microphone(level, FORMAT, t, appMuted);
      stats.frameReceived(BOB, CALL_KIND_AUDIO, 0);
      stats.audioDecoded(BOB, bobLevel, t);
      // Read once a second as the readout does, leaving the last second for the test's own reading.
      if (t % 1000 === 0 && t < from + ms) stats.snapshot(t);
    }
    return from + ms;
  }
  const ids = (hints: HealthHint[]): string[] => hints.map((h: HealthHint): string => h.id);
  /** Silent with a signal behind it (a stereo device cancelled in the browser's processing): exact zeros are "no signal", said apart (we-do-not-have-the-microphone.test.ts). */
  const LOST: number = 8e-7;

  it('tells the speaker their microphone is silent, with the way to choose another', () => {
    const stats: CallMediaStats = new CallMediaStats(CALL_SILENCE_RULE);
    const now: number = seconds(stats, 0, 8_000, LOST, false, SPEECH);
    const hints: HealthHint[] = at(stats, now);
    expect(hints).toEqual([{ id: 'mic-silent', peer: null, remedy: 'choose-microphone', text: SILENT_MICROPHONE_TEXT }]);
  });

  it('says nothing to a speaker who muted in the app', () => {
    const stats: CallMediaStats = new CallMediaStats(CALL_SILENCE_RULE);
    expect(at(stats, seconds(stats, 0, 30_000, ZERO, true, SPEECH))).toEqual([]);
  });

  it('clears when sound returns', () => {
    const stats: CallMediaStats = new CallMediaStats(CALL_SILENCE_RULE);
    const silentUntil: number = seconds(stats, 0, 8_000, LOST, false, SPEECH);
    expect(ids(at(stats, silentUntil))).toEqual(['mic-silent']);
    expect(at(stats, seconds(stats, silentUntil, 1_000, SPEECH, false, SPEECH))).toEqual([]);
  });

  it('tells the listener that a connected peer\'s sound arrives silent, unless they muted', () => {
    const stats: CallMediaStats = new CallMediaStats(CALL_SILENCE_RULE);
    const hints: HealthHint[] = at(stats, seconds(stats, 0, 8_000, SPEECH, false, ZERO));
    expect(ids(hints)).toEqual([`their-sound-silent:${BOB}`]);
    expect(hints[0].text).toContain("bob's sound arrives here, but it is silent");
    const muted: CallMediaStats = new CallMediaStats(CALL_SILENCE_RULE);
    expect(at(muted, seconds(muted, 0, 8_000, SPEECH, false, ZERO), true)).toEqual([]);
  });

  it('copies the silence into the diagnostics, by role and not by name', () => {
    const stats: CallMediaStats = new CallMediaStats(CALL_SILENCE_RULE);
    const now: number = seconds(stats, 0, 8_000, LOST, false, ZERO);
    const text: string = diagnosticsText({ at: now, snapshot: stats.snapshot(now), playback: new Map([[BOB, 'playing']]),
      carrier: { leader: true, session: 1n }, videoCodec: null, audioRoute: 'track-transforms', microphone: null, micDelivery: null }, { peerMuted: (): boolean => false }, 'Chrome 159');
    expect(text).toContain('level 8.0e-7, 1 s peak 8.0e-7 (silent)');
    expect(text).toContain(`  - ${SILENT_MICROPHONE_TEXT}`);
    expect(text).toContain("peer 1's sound arrives here, but it is silent");
    expect(text).not.toContain('bob');
  });
});

describe('the diagnostics on the microphone track', () => {
  it('say which of the three digital silences it is, and never the device id', () => {
    const stats: CallMediaStats = new CallMediaStats(CALL_SILENCE_RULE);
    stats.microphone(0, { sampleRate: 48_000, channels: 2 }, 20, false);
    const text: string = diagnosticsText({ at: 1000, snapshot: stats.snapshot(1000), playback: new Map(), carrier: { leader: true, session: 1n },
      videoCodec: null, audioRoute: 'track-transforms',
      microphone: { deviceId: 'a1b2c3-device-id', enabled: true, muted: true, readyState: 'live', channelCount: 2, echoCancellation: true, autoGainControl: true, noiseSuppression: true, voiceIsolation: null, frames: null }, micDelivery: null },
    { peerMuted: (): boolean => false }, 'Chrome 159');
    expect(text).toContain('Microphone track: live, enabled, muted by the browser or system, 2 ch, echo cancellation on');
    expect(text).not.toContain('a1b2c3-device-id');
  });
});

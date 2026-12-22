/**
 * The ways a call can hold a microphone and have no sound from it, each told apart and said.
 *
 *  - The track ended (unplugged): said, with the way to another microphone; the one chosen then
 *    comes up muted, because the app announced the microphone off when the old one ended.
 *  - The browser muted the track (the system or another app took the device): said as that.
 *  - Blocks of exact zeros: no signal at all, which a quiet room never is, said apart from "silent".
 *  - The browser's own count of frames delivered to the track, where it keeps one.
 *
 * Pure rules throughout: readings and levels in, hints and text out.
 */
import { describe, it, expect, vi } from 'vitest';
import { CallMediaStats, type HealthSnapshot } from '../call-media-stats';
import { CALL_SILENCE_RULE } from '../silent-audio';
import { healthHints, MICROPHONE_ENDED_TEXT, MICROPHONE_TAKEN_TEXT, NO_SIGNAL_TEXT, SILENT_MICROPHONE_TEXT, type HealthHint } from '../call-health-hints';
import { diagnosticsText } from '../call-diagnostics-text';
import { deliveryRate, deliveryText, framesOf } from '../mic-processing';
import { switchMicrophone } from '../microphone-switch';
import type { CallHealthReading, MicTrackState } from '../call-health';

const NOBODY_MUTED: { peerMuted: () => boolean } = { peerMuted: (): boolean => false };
const LIVE: MicTrackState = {
  deviceId: 'a1b2c3-device-id', enabled: true, muted: false, readyState: 'live', channelCount: 1,
  echoCancellation: true, autoGainControl: true, noiseSuppression: true, voiceIsolation: null, frames: null,
};

/** A microphone that delivered `level` in every block for seven seconds, past the rule's six. */
function after(level: number): HealthSnapshot {
  const stats: CallMediaStats = new CallMediaStats(CALL_SILENCE_RULE);
  for (let at: number = 0; at <= 7_000; at += 20) stats.microphone(level, { sampleRate: 48_000, channels: 1 }, at, false);
  return stats.snapshot(7_000);
}

function reading(snapshot: HealthSnapshot, microphone: MicTrackState | null, micDelivery: number | null = null): CallHealthReading {
  return { at: 7_000, snapshot, playback: new Map(), carrier: { leader: true, session: 1n }, videoCodec: null, audioRoute: 'track-transforms', microphone, micDelivery };
}

const microphoneHints = (r: CallHealthReading): HealthHint[] => healthHints(r, (): string => 'peer', NOBODY_MUTED).filter((h: HealthHint): boolean => h.peer === null);

describe('no signal, as distinct from silence', () => {
  it('is blocks of exact zeros for the rule\'s window', () => {
    expect(after(0)).toMatchObject({ micSilent: true, micNoSignal: true });
  });

  it('is not a signal that is merely lost: a cancelled stereo device reads 8e-7, silent and not zero', () => {
    expect(after(8e-7)).toMatchObject({ micSilent: true, micNoSignal: false });
  });

  it('is not a quiet room', () => {
    expect(after(5e-4)).toMatchObject({ micSilent: false, micNoSignal: false });
  });

  it('ends with the first block that carries anything', () => {
    const stats: CallMediaStats = new CallMediaStats(CALL_SILENCE_RULE);
    for (let at: number = 0; at <= 7_000; at += 20) stats.microphone(0, { sampleRate: 48_000, channels: 1 }, at, false);
    stats.microphone(8e-7, { sampleRate: 48_000, channels: 1 }, 7_020, false);
    expect(stats.snapshot(7_040)).toMatchObject({ micSilent: true, micNoSignal: false });
  });

  it('is never this app\'s own mute, whose blocks are zeros by design', () => {
    const stats: CallMediaStats = new CallMediaStats(CALL_SILENCE_RULE);
    for (let at: number = 0; at <= 7_000; at += 20) stats.microphone(0, { sampleRate: 48_000, channels: 1 }, at, true);
    expect(stats.snapshot(7_000)).toMatchObject({ micSilent: false, micNoSignal: false });
  });

  it('is said in its own words, in the notice and in the diagnostics', () => {
    expect(microphoneHints(reading(after(0), LIVE))).toEqual([{ id: 'mic-no-signal', peer: null, remedy: 'choose-microphone', text: NO_SIGNAL_TEXT }]);
    expect(microphoneHints(reading(after(8e-7), LIVE))).toEqual([{ id: 'mic-silent', peer: null, remedy: 'choose-microphone', text: SILENT_MICROPHONE_TEXT }]);
    expect(diagnosticsText(reading(after(0), LIVE), NOBODY_MUTED, 'Chrome 159 on Windows')).toContain('(no signal: every sample is zero)');
    expect(diagnosticsText(reading(after(8e-7), LIVE), NOBODY_MUTED, 'Chrome 159 on Windows')).toContain('(silent)');
  });
});

describe('a microphone the call no longer has', () => {
  it('says the browser muted the track, which explains the zeros that follow', () => {
    expect(microphoneHints(reading(after(0), { ...LIVE, muted: true }))).toEqual([{ id: 'mic-taken', peer: null, remedy: 'choose-microphone', text: MICROPHONE_TAKEN_TEXT }]);
  });

  it('does not call this app\'s own mute a microphone taken away', () => {
    const stats: CallMediaStats = new CallMediaStats(CALL_SILENCE_RULE);
    expect(microphoneHints(reading(stats.snapshot(7_000), { ...LIVE, enabled: false, muted: true }))).toEqual([]);
  });

  it('says a track that ended, before anything else, and offers another microphone', () => {
    expect(microphoneHints(reading(after(0), { ...LIVE, readyState: 'ended', muted: true })))
      .toEqual([{ id: 'mic-ended', peer: null, remedy: 'choose-microphone', text: MICROPHONE_ENDED_TEXT }]);
  });

  it('says nothing about a microphone that works', () => {
    expect(microphoneHints(reading(after(0.2), LIVE))).toEqual([]);
  });

  it('brings the microphone chosen after one ended up muted, as the app has already announced', async () => {
    const track = (readyState: MediaStreamTrackState): MediaStreamTrack =>
      ({ enabled: true, readyState, kind: 'audio', stop: vi.fn(), addEventListener: vi.fn() }) as unknown as MediaStreamTrack;
    const run = async (previous: MediaStreamTrack): Promise<MediaStreamTrack> => {
      const next: MediaStreamTrack = track('live');
      const held: MediaStreamTrack[] = [previous];
      const stream: MediaStream = {
        getAudioTracks: (): MediaStreamTrack[] => held, removeTrack: (t: MediaStreamTrack): void => { held.splice(held.indexOf(t), 1); }, addTrack: (t: MediaStreamTrack): void => { held.push(t); },
      } as unknown as MediaStream;
      const failure: unknown = await switchMicrophone('', {
        isClosed: (): boolean => false, stream: (): MediaStream => stream, pump: () => ({ replaceAudio: (): void => undefined }), onTrackEnded: (): void => undefined,
        acquire: async (): Promise<MediaStream> => ({ getAudioTracks: (): MediaStreamTrack[] => [next], getTracks: (): MediaStreamTrack[] => [next] }) as unknown as MediaStream,
      });
      expect(failure).toBeNull();
      return next;
    };
    expect((await run(track('ended'))).enabled).toBe(false);
    // A live microphone swapped for another keeps sending, as before.
    expect((await run(track('live'))).enabled).toBe(true);
  });
});

describe('the browser\'s own count of frames delivered to the track', () => {
  it('is read where the browser keeps one, and nowhere assumed', () => {
    expect(framesOf({ deliveredFrames: 48_480, totalFrames: 48_480, latency: 0.25 })).toEqual({ delivered: 48_480, total: 48_480 });
    expect(framesOf(undefined)).toBeNull();
    expect(framesOf({ deliveredFrames: '48480', totalFrames: 48_480 })).toBeNull();
  });

  it('becomes a rate between two readings of one device', () => {
    expect(deliveryRate({ at: 1_000, deviceId: 'd', delivered: 48_000 }, { at: 2_000, deviceId: 'd', delivered: 96_000 })).toBe(48_000);
    expect(deliveryRate({ at: 1_000, deviceId: 'd', delivered: 48_000 }, { at: 2_000, deviceId: 'd', delivered: 48_000 })).toBe(0);
    expect(deliveryRate(null, { at: 2_000, deviceId: 'd', delivered: 96_000 })).toBeNull();
    expect(deliveryRate({ at: 1_000, deviceId: 'd', delivered: 48_000 }, { at: 2_000, deviceId: 'other', delivered: 96_000 })).toBeNull();
  });

  it('is printed as whether frames still arrive, and how many did not', () => {
    expect(deliveryText({ delivered: 95_988, total: 96_000 }, 48_000)).toBe('48000 frames/s (12 of 96000 not delivered)');
    expect(deliveryText({ delivered: 48_000, total: 48_000 }, 0)).toBe('none in the last second (0 of 48000 not delivered)');
    expect(deliveryText(null, null)).toBe('not counted by this browser');
    const text: string = diagnosticsText(reading(after(0), { ...LIVE, frames: { delivered: 48_000, total: 48_000 } }, 0), NOBODY_MUTED, 'Chrome 159 on Windows');
    expect(text).toContain('Microphone frames from the device: none in the last second (0 of 48000 not delivered)');
  });
});

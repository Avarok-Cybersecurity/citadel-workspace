/**
 * The capture path in the diagnostics: the system family, and every processing setting the
 * microphone's track reports.
 *
 * The readout printed echo cancellation alone and no system, so two reports from the same browser
 * version could not be told apart by what processed the microphone -- and that differs by system.
 * Pure: settings and user agents in, text out.
 */
import { describe, it, expect } from 'vitest';
import { platformLabel, processingOf, processingText } from '../mic-processing';
import { diagnosticsText } from '../call-diagnostics-text';
import type { CallHealthReading } from '../call-health';

const CHROME_ON: Record<string, string> = {
  macOS: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36',
  Windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36',
  Linux: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36',
  ChromeOS: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36',
  Android: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36',
  iOS: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
};

describe('the capture path in the readout', () => {
  it('names the system family, and only that', () => {
    for (const [system, userAgent] of Object.entries(CHROME_ON)) expect(platformLabel(userAgent), system).toBe(system);
    expect(platformLabel('')).toBe('unknown system');
  });

  it('reads every processing setting the track reports', () => {
    expect(processingOf({ echoCancellation: true, autoGainControl: false, noiseSuppression: true, voiceIsolation: true, deviceId: 'a1b2c3' }))
      .toEqual({ echoCancellation: true, autoGainControl: false, noiseSuppression: true, voiceIsolation: true });
  });

  it('keeps a mode a browser names in place of a boolean, and reports nothing it was not told', () => {
    expect(processingOf({ echoCancellation: 'remote-only' }))
      .toEqual({ echoCancellation: 'remote-only', autoGainControl: null, noiseSuppression: null, voiceIsolation: null });
    expect(processingText(processingOf({ echoCancellation: 'remote-only' })))
      .toBe('echo cancellation "remote-only", auto gain not reported, noise suppression not reported, voice isolation not reported');
  });

  it('prints them on the microphone track\'s line, without the device id', () => {
    const reading: CallHealthReading = {
      at: 1_000, playback: new Map(), carrier: { leader: true, session: 1n }, videoCodec: null, audioRoute: 'track-transforms',
      snapshot: { micLevel: 0, micPeak: 0, micFormat: null, micSilent: false, micNoSignal: false, audioEncodeErrors: 0, lastAudioEncodeError: null, peers: [] },
      microphone: { deviceId: 'a1b2c3-device-id', enabled: true, muted: false, readyState: 'live', channelCount: 1,
        ...processingOf({ echoCancellation: true, autoGainControl: true, noiseSuppression: false }), frames: null }, micDelivery: null,
    };
    const text: string = diagnosticsText(reading, { peerMuted: (): boolean => false }, 'Chrome 159 on Windows');
    expect(text).toContain('Browser: Chrome 159 on Windows');
    expect(text).toContain('Microphone track: live, enabled, not muted, 1 ch, echo cancellation on, auto gain on, noise suppression off, voice isolation not reported');
    expect(text).not.toContain('a1b2c3');
  });
});

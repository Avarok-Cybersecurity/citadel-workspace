/**
 * Three defects that all present as a call which looks healthy and carries
 * nothing. Each fix propagates a pattern the sibling code already had.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { MediaCapabilityReport } from '@/lib/call/codec-support';

const g: Record<string, unknown> = globalThis as unknown as Record<string, unknown>;
const saved: Record<string, unknown> = {};
const KEYS: string[] = [
  'AudioEncoder', 'AudioDecoder', 'VideoEncoder', 'VideoDecoder',
  'MediaStreamTrackProcessor', 'MediaStreamTrackGenerator', 'AudioContext', 'AudioWorkletNode',
];

function stubWebCodecs(): void {
  for (const k of KEYS) saved[k] = g[k];
  // Enough of WebCodecs for the probe to get past its first gate.
  g.AudioEncoder = Object.assign(function () {}, {
    isConfigSupported: () => Promise.resolve({ supported: true }),
  });
  g.AudioDecoder = function (): void {};
  g.VideoEncoder = Object.assign(function () {}, {
    isConfigSupported: () => Promise.resolve({ supported: false }),
  });
  g.VideoDecoder = function (): void {};
  g.MediaStreamTrackProcessor = function (): void {};
  g.MediaStreamTrackGenerator = function (): void {};
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: () => Promise.resolve({}), enumerateDevices: () => Promise.resolve([]) },
  });
}

describe('probeMediaCapabilities', () => {
  beforeEach(() => { vi.resetModules(); stubWebCodecs(); });
  afterEach(() => { for (const k of KEYS) g[k] = saved[k]; });

  it.each(['MediaStreamTrackProcessor', 'MediaStreamTrackGenerator'])(
    'refuses to report supported without %s or an audio worklet to stand in for it',
    async (missing: string) => {
      delete g[missing];
      const { probeMediaCapabilities } = await import('../codec-support');

      const result: MediaCapabilityReport = await probeMediaCapabilities();

      // Previously supported:true — the call rang, connected, ticked its timer
      // and carried no audio in either direction.
      expect(result.supported).toBe(false);
      expect(result.reason).toBeTruthy();
    },
  );

  it('supports Safari and Firefox, which have audio worklets instead', async () => {
    delete g.MediaStreamTrackProcessor;
    delete g.MediaStreamTrackGenerator;
    g.AudioContext = function (): void {};
    g.AudioWorkletNode = function (): void {};
    const { probeMediaCapabilities } = await import('../codec-support');

    expect((await probeMediaCapabilities()).supported).toBe(true);
  });

  it('still reports supported when both are present', async () => {
    const { probeMediaCapabilities } = await import('../codec-support');

    expect((await probeMediaCapabilities()).supported).toBe(true);
  });
});

describe('cannotCallReason', () => {
  const IPHONE_18: string = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1';
  const FIREFOX_ANDROID: string = 'Mozilla/5.0 (Android 16; Mobile; rv:148.0) Gecko/148.0 Firefox/148.0';

  it('names the iOS version a phone needs, and a browser elsewhere', async () => {
    const { cannotCallReason } = await import('../audio-capability');

    expect(cannotCallReason({ userAgent: IPHONE_18, maxTouchPoints: 5 })).toBe('Calls need iOS 26 or later. Update this device in Settings, then try again.');
    expect(cannotCallReason({ userAgent: FIREFOX_ANDROID, maxTouchPoints: 5 })).toContain('Chrome');
    expect(cannotCallReason({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64)', maxTouchPoints: 0 })).toContain('latest');
  });
});

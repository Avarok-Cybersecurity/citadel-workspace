/**
 * The ladder's pause reaches the encoder: drops the agent reports, spaced out
 * over seconds, stop the picture and say so once; a burst does not; a clean
 * period brings the picture back with a keyframe and says so once.
 *
 * VideoEncoder is stubbed because there is none here; everything else is the
 * production path.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CALL_TRACK_AUDIO, CALL_TRACK_VIDEO } from '@/types/p2p-commands';
import { SendEncoder } from '../send-encoder';
import { AUDIO_ONLY_RUNG, DROP_STEP_SPACING_MS, PAUSED_RECOVERY_STREAK, RECOVERY_STREAK } from '../congestion';

const keyframes: boolean[] = [];
class StubVideoEncoder {
  state: string = 'configured';
  encodeQueueSize: number = 0;
  constructor(private readonly init: { output: (chunk: unknown) => void }) {}
  configure(): void {}
  encode(_frame: unknown, options: { keyFrame: boolean }): void {
    keyframes.push(options.keyFrame);
    this.init.output({ type: options.keyFrame ? 'key' : 'delta', timestamp: 0, byteLength: 1, copyTo: (): void => undefined });
  }
  close(): void { this.state = 'closed'; }
}
vi.stubGlobal('VideoEncoder', StubVideoEncoder);

const frame = (): VideoFrame => ({ timestamp: 0, close: (): void => undefined }) as unknown as VideoFrame;
let encoder: SendEncoder;
let told: boolean[];
const sent = (): number => { const before: number = keyframes.length; encoder.encodeVideo(frame(), false); return keyframes.length - before; };
const dropsOver = (count: number, spacing: number): void => {
  for (let i: number = 0; i < count; i += 1) encoder.linkFellBehind(i % 2 ? CALL_TRACK_AUDIO : CALL_TRACK_VIDEO, i * spacing);
};

describe('video paused for the link', () => {
  beforeEach(() => {
    keyframes.length = 0;
    told = [];
    encoder = new SendEncoder(() => undefined, (paused: boolean) => told.push(paused), () => undefined);
    encoder.configure([{ codec: 'vp09.00.31.08', hardware: false }], 'vp09.00.31.08');
    sent();
  });

  it('pauses on drops sustained over seconds, says so once and sends no picture', () => {
    dropsOver(AUDIO_ONLY_RUNG, DROP_STEP_SPACING_MS);
    expect(told).toEqual([true]);
    expect(sent()).toBe(0);
  });

  it('is not paused by a burst of drops inside one second', () => {
    dropsOver(50, 10);
    expect(told).toEqual([]);
    expect(sent()).toBe(1);
  });

  it('comes back after a sustained clean period, with a keyframe, and says so once', () => {
    dropsOver(AUDIO_ONLY_RUNG, DROP_STEP_SPACING_MS);
    for (let i: number = 0; i < PAUSED_RECOVERY_STREAK - 1; i += 1) encoder.applyQualityReport('clean', 7n, 0);
    expect(sent()).toBe(0);
    encoder.applyQualityReport('clean', 7n, 0);
    expect(told).toEqual([true, false]);
    expect(sent()).toBe(1);
    expect(keyframes[keyframes.length - 1]).toBe(true);
    for (let i: number = 0; i < RECOVERY_STREAK; i += 1) encoder.applyQualityReport('clean', 7n, 0);
    expect(told).toEqual([true, false]);
  });

  it('never pauses a picture the person chose the size of', () => {
    encoder.setQuality('high');
    dropsOver(AUDIO_ONLY_RUNG * 2, DROP_STEP_SPACING_MS);
    expect(told).toEqual([]);
    expect(sent()).toBe(1);
  });
});

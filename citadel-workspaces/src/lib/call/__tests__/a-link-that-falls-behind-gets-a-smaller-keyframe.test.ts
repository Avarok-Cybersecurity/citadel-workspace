/**
 * The agent drops a track the link cannot take and waits for a keyframe. The
 * encoder has to make that keyframe next, of the track that was dropped, and a
 * smaller one unless the person chose the size.
 *
 * VideoEncoder is stubbed because there is none here; everything else is the
 * production path.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CALL_TRACK_SCREEN, CALL_TRACK_VIDEO } from '@/types/p2p-commands';
import { SendEncoder } from '../send-encoder';

interface Encoded { height: number; keyFrame: boolean }
const encoded: Encoded[] = [];

class StubVideoEncoder {
  state: string = 'configured';
  encodeQueueSize: number = 0;
  private height: number = 0;
  constructor(private readonly init: { output: (chunk: unknown) => void }) {}
  configure(config: { height: number }): void { this.height = config.height; }
  encode(_frame: unknown, options: { keyFrame: boolean }): void {
    encoded.push({ height: this.height, keyFrame: options.keyFrame });
    this.init.output({ type: options.keyFrame ? 'key' : 'delta', timestamp: 0, byteLength: 1, copyTo: (): void => undefined });
  }
  close(): void { this.state = 'closed'; }
}
vi.stubGlobal('VideoEncoder', StubVideoEncoder);

let encoder: SendEncoder;
const frame = (): VideoFrame => ({ timestamp: 0, close: (): void => undefined }) as unknown as VideoFrame;
const camera = (): Encoded => { encoder.encodeVideo(frame(), false); return encoded[encoded.length - 1]; };
const screen = (): Encoded => { encoder.encodeScreen(frame(), false); return encoded[encoded.length - 1]; };

describe('a link that does not keep up', () => {
  beforeEach(() => {
    encoder = new SendEncoder(() => undefined, () => undefined, () => undefined);
    encoder.configure([{ codec: 'vp09.00.31.08', hardware: false }], 'vp09.00.31.08');
  });

  it('is sent a smaller keyframe next', () => {
    const before: Encoded = camera();
    expect(camera().keyFrame).toBe(false);
    encoder.linkFellBehind(CALL_TRACK_VIDEO, 0);
    const after: Encoded = camera();
    expect(after.keyFrame).toBe(true);
    expect(after.height).toBeLessThan(before.height);
  });

  it('is sent a keyframe of the size the person chose, if they did', () => {
    encoder.setQuality('high');
    const before: Encoded = camera();
    encoder.linkFellBehind(CALL_TRACK_VIDEO, 0);
    expect(camera()).toEqual({ height: before.height, keyFrame: true });
  });

  it('is sent one of the shared screen when that is what was dropped', () => {
    encoder.setQuality('high');
    camera();
    screen();
    encoder.linkFellBehind(CALL_TRACK_SCREEN, 0);
    expect(camera().keyFrame).toBe(false);
    expect(screen().keyFrame).toBe(true);
  });
});

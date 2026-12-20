/**
 * Renegotiation rebuilt the camera encoder on the new codec and left the
 * screen encoder on the old one.
 *
 * Peers rebuild every decoder they hold for us when we announce a new codec --
 * the screen's included -- so a share running across a renegotiation became
 * frames their decoder parsed with the wrong codec: "marked key but wasn't a
 * key frame", and a blank stage. The fake records only what each encoder was
 * configured with; jsdom has no WebCodecs.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { VideoCodec } from '../codec-support';
import type { SendEncoder as SendEncoderType } from '../send-encoder';

class RecordingVideoEncoder {
  static instances: RecordingVideoEncoder[] = [];
  state: string = 'unconfigured';
  codecs: string[] = [];
  encodeQueueSize: number = 0;
  constructor() { RecordingVideoEncoder.instances.push(this); }
  configure(config: { codec: string }): void { this.state = 'configured'; this.codecs.push(config.codec); }
  encode(): void {}
  close(): void { this.state = 'closed'; }
}

const AV1: VideoCodec = 'av01.0.05M.08';
const VP9: VideoCodec = 'vp09.00.31.08';
const screenFrame = (): VideoFrame => ({ timestamp: 0, close: (): void => {} }) as unknown as VideoFrame;

beforeEach(() => {
  RecordingVideoEncoder.instances = [];
  vi.stubGlobal('VideoEncoder', RecordingVideoEncoder);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('a share running when the send codec changes', () => {
  it('moves to the new codec with the camera', async () => {
    const { SendEncoder } = await import('../send-encoder');
    const sender: SendEncoderType = new SendEncoder(() => {}, () => {}, () => {});
    sender.configure([{ codec: AV1, hardware: false }, { codec: VP9, hardware: false }], AV1);

    sender.encodeScreen(screenFrame(), false);
    // The peer turns out to decode only VP9.
    const changed: boolean = sender.renegotiate([[{ codec: VP9, hardware: false, maxHeight: 720 }]]);
    sender.encodeScreen(screenFrame(), false);

    expect(changed).toBe(true);
    const screenCodecs: string[] = RecordingVideoEncoder.instances.map((e) => e.codecs[0]);
    expect(screenCodecs, 'the share kept encoding the codec peers had just been told was gone').toEqual([AV1, VP9]);
    expect(RecordingVideoEncoder.instances[0].state).toBe('closed');
  });
});

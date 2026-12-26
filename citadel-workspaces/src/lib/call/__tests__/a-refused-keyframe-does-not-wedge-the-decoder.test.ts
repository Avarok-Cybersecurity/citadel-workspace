/**
 * Field report, 2026-12-16: on receive, repeatedly,
 *   DataError: ... marked as type 'key' but wasn't a key frame.
 * then, frame after frame,
 *   A key frame is required after configure() or flush().
 * thrown out of the 'websocket-message' handler, and at times no picture.
 *
 * VideoDecoder.decode() REFUSES such chunks synchronously and stays configured.
 * Our decoder primed itself before calling decode(), so after one refused
 * keyframe every delta went straight to a decoder that still required a
 * keyframe, each throwing; the async `error` callback never fired, so nothing
 * asked the peer for the keyframe that would end it, and the owner never
 * learned the video stream had appeared (ReceiverPool's notify sat after the
 * throw). The stub is Chrome's refusal logic; see chrome-like-video-decoder.
 */
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { CALL_FLAG_KEYFRAME, CALL_KIND_VIDEO } from '@/types/p2p-commands';
import type { WireFrame } from '../frame-codec';
import type { VideoDecoderHandle } from '../media-decoders';
import type { ReceiverPool as ReceiverPoolType } from '../receiver-pool';
import {
  ChromeLikeVideoDecoder, FakeEncodedVideoChunk, NOT_A_KEYFRAME, VP9_KEYFRAME,
} from './chrome-like-video-decoder';

const VP9: string = 'vp09.00.31.08';

function video(payload: Uint8Array, key: boolean): WireFrame {
  return { track: 1, kind: CALL_KIND_VIDEO, timestamp: 0, flags: key ? CALL_FLAG_KEYFRAME : 0, payload };
}
const delta: WireFrame = video(new Uint8Array([0x86, 0x00]), false);

beforeEach(() => {
  ChromeLikeVideoDecoder.instances = [];
  vi.stubGlobal('VideoDecoder', ChromeLikeVideoDecoder);
  vi.stubGlobal('EncodedVideoChunk', FakeEncodedVideoChunk);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('a keyframe the decoder refuses', () => {
  it('throws nothing, then or for the deltas after it', async () => {
    const { createVideoDecoder } = await import('../media-decoders');
    const handle: VideoDecoderHandle = createVideoDecoder(VP9, () => {}, () => {}, () => {});

    expect(() => handle.decode(video(NOT_A_KEYFRAME, true)), 'the refusal escaped into the event handler').not.toThrow();
    for (let i: number = 0; i < 30; i += 1) {
      expect(() => handle.decode(delta), '"a key frame is required" thrown per frame').not.toThrow();
    }
    expect(handle.isPrimed(), 'a refused keyframe left the decoder primed').toBe(false);
    expect(ChromeLikeVideoDecoder.instances[0].decoded, 'deltas were fed to a decoder that needs a keyframe').toEqual([]);
  });

  it('asks the peer for a keyframe at once, and recovers on the next real one', async () => {
    const { createVideoDecoder } = await import('../media-decoders');
    let asks: number = 0;
    const handle: VideoDecoderHandle = createVideoDecoder(VP9, () => {}, () => {}, () => { asks += 1; }, () => 0);

    handle.decode(video(NOT_A_KEYFRAME, true));
    expect(asks, 'nothing asked for the keyframe that ends the stall').toBe(1);

    handle.decode(video(VP9_KEYFRAME, true));
    handle.decode(delta);
    expect(ChromeLikeVideoDecoder.instances[0].decoded).toEqual(['key', 'delta']);
    expect(handle.isPrimed()).toBe(true);
  });
});

describe('the receiver that owns the decoder', () => {
  beforeEach(() => {
    vi.stubGlobal('MediaStreamTrackGenerator', class {
      writable: { getWriter: () => { write: () => Promise<void>; close: () => Promise<void> } } = {
        getWriter: (): { write: () => Promise<void>; close: () => Promise<void> } =>
          ({ write: async (): Promise<void> => {}, close: async (): Promise<void> => {} }),
      };
      stop(): void {}
      constructor(readonly init: { kind: string }) {}
    });
    vi.stubGlobal('MediaStream', class { constructor(readonly tracks: unknown[] = []) {} getTracks(): unknown[] { return this.tracks; } });
  });

  it('still announces the video stream when its first keyframe is refused', async () => {
    // Before: the throw skipped the notify, and the next frame saw the sink
    // already there, so the tile was never told -- no picture even after the
    // stream recovered.
    const { ReceiverPool } = await import('../receiver-pool');
    const onStreamsChanged: Mock<() => void> = vi.fn<() => void>();
    const pool: ReceiverPoolType = new ReceiverPool({ onStreamsChanged, onNeedKeyframe: (): void => {}, fallbackCodec: (): string => VP9, onAudioDecoded: (): void => {}, onAudioDecodeError: (): void => {} });

    pool.accept(7n, video(NOT_A_KEYFRAME, true));

    expect(onStreamsChanged).toHaveBeenCalledTimes(1);
    expect(pool.videoStreams().has(7n)).toBe(true);
  });
});

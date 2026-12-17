/**
 * A decoder configured for one codec refuses another codec's keyframe as
 * "marked key but wasn't a key frame" -- the field report's first error.
 *
 * The decoder is configured from the peer's ANNOUNCED send codec, which rides
 * the reliable signal chain while frames ride the media path, and the two race:
 * the caller's media session opens (and frames flow) before the CallAccept's
 * codec is adopted, so the first decoder is built from our own codec as a guess;
 * and a renegotiated encoder's first keyframe can overtake the CallMediaState
 * that announces it. The keyframe itself says which codec it is.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CALL_FLAG_KEYFRAME, CALL_KIND_VIDEO } from '@/types/p2p-commands';
import type { WireFrame } from '../frame-codec';
import { codecForKeyframe } from '../keyframe-codec';
import type { VideoDecoderHandle } from '../media-decoders';
import {
  AV1_KEYFRAME, ChromeLikeVideoDecoder, FakeEncodedVideoChunk, H264_KEYFRAME, NOT_A_KEYFRAME, VP9_KEYFRAME,
} from './chrome-like-video-decoder';

const AV1: string = 'av01.0.05M.08';
const VP9: string = 'vp09.00.31.08';
const H264: string = 'avc1.42E01F';

describe('codecForKeyframe', () => {
  it('names each codec from its keyframe', () => {
    expect(codecForKeyframe(AV1_KEYFRAME, VP9)).toBe(AV1);
    expect(codecForKeyframe(VP9_KEYFRAME, AV1)).toBe(VP9);
    expect(codecForKeyframe(H264_KEYFRAME, AV1)).toBe(H264);
  });

  it('keeps the configured codec when the keyframe agrees', () => {
    expect(codecForKeyframe(VP9_KEYFRAME, VP9)).toBe(VP9);
    expect(codecForKeyframe(H264_KEYFRAME, 'avc1.640028')).toBe('avc1.640028');
  });

  it('changes nothing for a start it does not recognise', () => {
    // Only a positive identification may override the announcement.
    expect(codecForKeyframe(NOT_A_KEYFRAME, VP9)).toBe(VP9);
    expect(codecForKeyframe(new Uint8Array([]), AV1)).toBe(AV1);
    // An AV1 OBU byte with the reserved bit set is not an AV1 temporal unit.
    expect(codecForKeyframe(new Uint8Array([0x13, 0x00]), VP9)).toBe(VP9);
  });
});

describe('a decoder told the wrong codec', () => {
  beforeEach(() => {
    ChromeLikeVideoDecoder.instances = [];
    vi.stubGlobal('VideoDecoder', ChromeLikeVideoDecoder);
    vi.stubGlobal('EncodedVideoChunk', FakeEncodedVideoChunk);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  function key(payload: Uint8Array): WireFrame {
    return { track: 1, kind: CALL_KIND_VIDEO, timestamp: 0, flags: CALL_FLAG_KEYFRAME, payload };
  }

  it('decodes the AV1 stream that actually arrived, not the VP9 it guessed', async () => {
    const { createVideoDecoder } = await import('../media-decoders');
    let asks: number = 0;
    const handle: VideoDecoderHandle = createVideoDecoder(VP9, () => {}, () => {}, () => { asks += 1; });

    handle.decode(key(AV1_KEYFRAME));

    const decoder: ChromeLikeVideoDecoder = ChromeLikeVideoDecoder.instances[0];
    expect(decoder.codec, 'still parsing AV1 with the VP9 parser').toBe(AV1);
    expect(decoder.decoded).toEqual(['key']);
    expect(handle.isPrimed()).toBe(true);
    expect(asks, 'a correctly decoded keyframe asked for another').toBe(0);
  });

  it('does not reconfigure a decoder whose codec was right', async () => {
    const { createVideoDecoder } = await import('../media-decoders');
    const handle: VideoDecoderHandle = createVideoDecoder(VP9, () => {}, () => {}, () => {});

    handle.decode(key(VP9_KEYFRAME));

    expect(ChromeLikeVideoDecoder.instances[0].configured).toEqual([VP9]);
  });
});

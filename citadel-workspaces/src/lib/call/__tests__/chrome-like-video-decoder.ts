/**
 * A VideoDecoder stand-in that refuses chunks the way Chrome does.
 *
 * jsdom has no WebCodecs, so a fake is unavoidable; this one encodes the two
 * synchronous refusals from Chrome's video_decoder.cc that the field report
 * shows, and nothing else:
 *
 *  - after configure() a keyframe is required: a delta throws DataError
 *    "A key frame is required after configure() or flush()";
 *  - a chunk marked `key` is parsed with the CONFIGURED codec's parser, and one
 *    that does not parse as that codec's keyframe throws DataError "marked as
 *    type `key` but wasn't a key frame". The decoder stays configured.
 *
 * The keyframe starts below are the real ones each codec's encoder emits.
 */

export const AV1_KEYFRAME: Uint8Array = new Uint8Array([0x12, 0x00, 0x0a, 0x0b, 0x00, 0x00]);
export const VP9_KEYFRAME: Uint8Array = new Uint8Array([0x82, 0x49, 0x83, 0x42, 0x00, 0x05]);
export const H264_KEYFRAME: Uint8Array = new Uint8Array([0x00, 0x00, 0x00, 0x01, 0x67, 0x42]);
/** Marked key on the wire, but no codec's keyframe: what a corrupted frame looks like. */
export const NOT_A_KEYFRAME: Uint8Array = new Uint8Array([0xff, 0xff, 0xff, 0xff]);

function parsesAsKeyframe(codec: string, data: Uint8Array): boolean {
  if (codec.startsWith('av01')) return data[0] === 0x12 || data[0] === 0x0a;
  if (codec.startsWith('vp09')) return (data[0] & 0xc0) === 0x80 && data[1] === 0x49 && data[2] === 0x83 && data[3] === 0x42;
  if (codec.startsWith('avc1')) return data[0] === 0 && data[1] === 0 && data[2] === 0 && data[3] === 1;
  return false;
}

interface ChunkInit { type: 'key' | 'delta'; data: Uint8Array }

export class ChromeLikeVideoDecoder {
  static instances: ChromeLikeVideoDecoder[] = [];
  state: 'unconfigured' | 'configured' | 'closed' = 'unconfigured';
  codec: string = '';
  configured: string[] = [];
  decoded: Array<'key' | 'delta'> = [];
  private keyRequired: boolean = true;

  constructor(readonly init: { output: (frame: unknown) => void; error: (error: unknown) => void }) {
    ChromeLikeVideoDecoder.instances.push(this);
  }

  configure(config: { codec: string }): void {
    this.state = 'configured';
    this.codec = config.codec;
    this.configured.push(config.codec);
    this.keyRequired = true;
  }

  decode(chunk: { init: ChunkInit }): void {
    if (this.state !== 'configured') throw new DOMException('Cannot call decode on a closed codec.', 'InvalidStateError');
    if (this.keyRequired) {
      if (chunk.init.type !== 'key') {
        throw new DOMException('A key frame is required after configure() or flush().', 'DataError');
      }
      if (!parsesAsKeyframe(this.codec, chunk.init.data)) {
        throw new DOMException("An EncodedVideoChunk was marked as type `key` but wasn't a key frame.", 'DataError');
      }
      this.keyRequired = false;
    }
    this.decoded.push(chunk.init.type);
  }

  close(): void { this.state = 'closed'; }
}

export class FakeEncodedVideoChunk {
  constructor(readonly init: ChunkInit) {}
}

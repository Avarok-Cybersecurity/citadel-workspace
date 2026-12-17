/**
 * Which codec a keyframe was encoded with, read from the keyframe itself.
 *
 * A decoder is configured from what the peer SAID it sends, and that
 * announcement travels on the reliable signal chain while the frames travel on
 * the lossy media path. The two race: frames flow as soon as the media session
 * opens, before the CallAccept's codec has been adopted, and a renegotiated
 * encoder's first keyframe can overtake the CallMediaState announcing it. A
 * decoder configured for one codec parses another codec's keyframe as "marked
 * key but wasn't a key frame", refuses it, and shows nothing.
 *
 * The keyframe is the authority on what arrived; the announcement is the
 * opening guess. Each codec's keyframe has a distinctive start, so the decoder
 * can check before decoding. Only a POSITIVE identification changes anything:
 * an unrecognised start is left to the decoder as configured.
 */
import { VIDEO_CODEC_PREFERENCE, type VideoCodec } from './codec-support';

/** The four-character family a codec string belongs to: av01, vp09, avc1. */
function family(codec: string): string {
  return codec.slice(0, 4);
}

/** H.264 in Annex B: every access unit opens with a 3- or 4-byte start code. */
function isAnnexB(p: Uint8Array): boolean {
  return p.length >= 4 && p[0] === 0 && p[1] === 0 && (p[2] === 1 || (p[2] === 0 && p[3] === 1));
}

/** A VP9 profile-0 keyframe: frame marker 0b10, then the sync code 49 83 42. */
function isVp9Keyframe(p: Uint8Array): boolean {
  return p.length >= 4 && (p[0] & 0xc0) === 0x80 && p[1] === 0x49 && p[2] === 0x83 && p[3] === 0x42;
}

/** AV1 low-overhead OBUs: a temporal unit opens with a temporal delimiter or sequence header. */
function isAv1TemporalUnit(p: Uint8Array): boolean {
  if (p.length < 2 || (p[0] & 0x81) !== 0) return false; // forbidden and reserved bits
  const obuType: number = (p[0] >> 3) & 0x0f;
  return obuType === 1 || obuType === 2;
}

function sniffFamily(payload: Uint8Array): string | null {
  if (isAnnexB(payload)) return 'avc1';
  if (isVp9Keyframe(payload)) return 'vp09';
  if (isAv1TemporalUnit(payload)) return 'av01';
  return null;
}

/**
 * The codec to decode this keyframe with: `configured` unless the keyframe is
 * recognisably another family, in which case that family's codec string.
 */
export function codecForKeyframe(payload: Uint8Array, configured: string): string {
  const sniffed: string | null = sniffFamily(payload);
  if (sniffed === null || sniffed === family(configured)) return configured;
  const match: VideoCodec | undefined = VIDEO_CODEC_PREFERENCE.find((c): boolean => family(c) === sniffed);
  return match ?? configured;
}

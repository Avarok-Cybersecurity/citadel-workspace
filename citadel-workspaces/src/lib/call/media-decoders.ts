/**
 * Decoder halves of the media pipeline. Split from media-pipeline so each side
 * stays under the file cap; the encoder half lives there.
 */
export interface VideoDecoderHandle {
  decode: (frame: WireFrame) => void;
  close: () => void;
  /** True once a keyframe has been seen and output is meaningful. */
  isPrimed: () => boolean;
  /** The reference chain broke upstream (a gap, a restarted sender): hold every frame until a keyframe, and ask for one now. */
  awaitKeyframe: () => void;
}

/**
 * Decode video, holding back until a keyframe arrives.
 *
 * Feeding a decoder delta frames first produces a smeared, blocky picture that
 * slowly corrects itself. Showing nothing until the stream can actually be
 * decoded reads as "connecting"; showing corruption reads as "broken".
 */
import { AUDIO_CODEC, AUDIO_CHANNELS, AUDIO_SAMPLE_RATE } from './codec-support';
import { canStartDecoding, frameToDecoderChunk, type WireFrame } from './frame-codec';
import { codecForKeyframe } from './keyframe-codec';
import { warnLog } from '@/lib/debug-config';
import type { DecoderChunkInit } from '@/lib/call/frame-codec';

/**
 * How long to wait before asking a peer for a keyframe again.
 *
 * While a decoder is un-primed EVERY arriving delta frame is undecodable, and
 * each one used to send a `CallKeyframeRequest` — a RELIABLE signal, on the same
 * chain `CallEnd` travels. At thirty frames a second that is thirty signals a
 * second, per track, per peer, for as long as it takes the far side to notice
 * and produce a keyframe. Which is at least a round trip plus an encode, so the
 * flood is guaranteed to happen every time a stream starts or a decoder resets.
 *
 * Half a second is longer than a round trip on any link worth calling on and
 * shorter than a person notices a frozen tile. Asking again matters — a request
 * can be lost, and then nothing else would ever ask.
 */
const KEYFRAME_REQUEST_INTERVAL_MS: number = 500;

export function createVideoDecoder(
  codec: string,
  onFrame: (frame: VideoFrame) => void,
  onError: (error: Error) => void,
  onNeedKeyframe: () => void,
  /** Injected so a test is not at the mercy of a real clock. */
  now: () => number = (): number => Date.now(),
): VideoDecoderHandle {
  let primed: boolean = false;
  /** When we last asked this peer for a keyframe; -Infinity means never. */
  let lastKeyframeRequestAt: number = -Infinity;
  /** What the decoder is configured for now; a keyframe can correct it. */
  let configured: string = codec;
  /** One warning per run of refusals, not one per frame. */
  let refusalReported: boolean = false;

  /** Ask, but never more often than the interval above. */
  const askForKeyframe = (): void => {
    const at: number = now();
    if (at - lastKeyframeRequestAt < KEYFRAME_REQUEST_INTERVAL_MS) return;
    lastKeyframeRequestAt = at;
    onNeedKeyframe();
  };

  /** The reference chain is broken: only a keyframe recovers it, so ask now. */
  const needKeyframeNow = (): void => {
    primed = false;
    // Not throttled: this is rare and is the one moment the peer most needs to
    // hear from us. The flood came from the per-frame path.
    lastKeyframeRequestAt = -Infinity;
    askForKeyframe();
  };

  const decoder: VideoDecoder = new VideoDecoder({
    output: onFrame,
    error: (error): void => {
      needKeyframeNow();
      onError(error instanceof Error ? error : new Error(String(error)));
    },
  });

  decoder.configure({ codec, optimizeForLatency: true });

  return {
    decode(frame: WireFrame): void {
      // A fatal error closes the codec asynchronously; a frame can race that
      // callback, and decode() on a closed codec throws out of the caller's
      // event handler. The owner rebuilds the decoder — this just stays quiet.
      if (decoder.state === 'closed') return;
      if (!primed) {
        if (!canStartDecoding(frame)) {
          // Rate-limited: every frame arriving before the keyframe is
          // undecodable, and each one used to send a reliable signal.
          askForKeyframe();
          return;
        }
        // See keyframe-codec: the announcement can lag the stream it names.
        const actual: string = codecForKeyframe(frame.payload, configured);
        if (actual !== configured) {
          decoder.configure({ codec: actual, optimizeForLatency: true });
          configured = actual;
        }
      }
      const init: DecoderChunkInit = frameToDecoderChunk(frame);
      try {
        decoder.decode(new EncodedVideoChunk(init));
      } catch (error) {
        // decode() REFUSES a chunk synchronously (DataError) when a keyframe is
        // required and this is not one -- including a "key" the codec parses
        // as something else. The decoder stays configured and still needs a
        // keyframe. Priming before this call made every following delta throw
        // "a key frame is required" out of the event handler, frame after
        // frame, and nothing asked the peer for the keyframe that would end it.
        if (!refusalReported) warnLog('Call', 'video decoder refused a frame; waiting for a keyframe', error);
        refusalReported = true;
        needKeyframeNow();
        return;
      }
      primed = true;
      refusalReported = false;
    },
    close(): void {
      if (decoder.state !== 'closed') decoder.close();
    },
    isPrimed: () => primed,
    awaitKeyframe: needKeyframeNow,
  };
}

export interface AudioDecoderHandle {
  decode: (frame: WireFrame) => void;
  close: () => void;
}

export function createAudioDecoder(
  onData: (data: AudioData) => void,
  onError: (error: Error) => void,
): AudioDecoderHandle {
  const decoder: AudioDecoder = new AudioDecoder({
    output: onData,
    error: (error): void => onError(error instanceof Error ? error : new Error(String(error))),
  });

  let refusalReported: boolean = false;

  decoder.configure({
    codec: AUDIO_CODEC,
    sampleRate: AUDIO_SAMPLE_RATE,
    numberOfChannels: AUDIO_CHANNELS,
  });

  return {
    decode(frame: WireFrame): void {
      // Same closed-codec race as the video decoder; see above.
      if (decoder.state === 'closed') return;
      try {
        decoder.decode(new EncodedAudioChunk(frameToDecoderChunk(frame)));
      } catch (error) {
        // Opus frames stand alone, so a refused one is simply lost -- but it
        // must not throw out of the event handler that delivered it, and the
        // codec is still open, so this is not the owner's rebuild path.
        if (!refusalReported) warnLog('Call', 'audio decoder refused a frame', error);
        refusalReported = true;
      }
    },
    close(): void {
      if (decoder.state !== 'closed') decoder.close();
    },
  };
}

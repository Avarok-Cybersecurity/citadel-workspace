/**
 * The outbound audio of a call: the microphone's blocks, in the channel count receivers decode,
 * through an Opus encoder built for the format the device actually delivers.
 *
 * Split from SendEncoder, which keeps the video half and the congestion state: audio has none of
 * either, and a dead audio encoder is the one failure a call cannot carry, so it is reported
 * outward (onError) as well as logged.
 */
import { createAudioEncoder, type AudioEncoderHandle, type AudioFormat } from './media-pipeline';
import { toEncoderChannels } from './audio-downmix';
import type { WireFrame } from './frame-codec';
import { warnLog } from '@/lib/debug-config';

export class AudioSend {
  private encoder: AudioEncoderHandle | null = null;

  constructor(
    private readonly onFrame: (frame: WireFrame) => void,
    private readonly onError: (error: Error) => void,
  ) {}

  encode(captured: AudioData): void {
    // The channel count the encoder takes and the receivers decode; see audio-downmix.ts.
    const data: AudioData = toEncoderChannels(captured);
    if (data !== captured) captured.close();
    const format: AudioFormat = { sampleRate: data.sampleRate, numberOfChannels: data.numberOfChannels };
    // A device change mid-call can change the format; see createAudioEncoder.
    if (this.encoder && !this.encoder.accepts(format)) this.restart();
    if (!this.encoder) {
      // Audio has no fallback, so a dead encoder means silence -- which is why this one is a
      // warning in every build, not a debug line.
      const built: AudioEncoderHandle = createAudioEncoder(this.onFrame, (error: Error): void => {
        warnLog('Call', 'audio encode error', error);
        this.onError(error);
        // Only its own handle: a late error from a replaced encoder must not drop the live one.
        if (this.encoder === built) this.encoder = null;
      }, format);
      this.encoder = built;
    }
    this.encoder.encode(data);
    data.close();
  }

  /** Close the encoder; the next block builds a fresh one. */
  restart(): void {
    this.encoder?.close();
    this.encoder = null;
  }
}

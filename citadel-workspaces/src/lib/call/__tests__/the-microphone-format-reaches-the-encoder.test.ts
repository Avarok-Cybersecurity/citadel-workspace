/**
 * Field report, 2026-12-16: the far side could SEE this person's video and
 * could not HEAR them.
 *
 * The audio encoder was configured from constants -- 48 kHz mono -- while the
 * microphone's AudioData carries whatever the device delivers: getUserMedia's
 * `sampleRate` and `channelCount` are ideals, not requirements. A 44.1 kHz or
 * stereo microphone hands the encoder data that does not match, WebCodecs fails
 * the encode and closes the codec (Chrome: "Input audio buffer is incompatible
 * with codec parameters"), the owner rebuilds the same configuration for the
 * next frame, and it fails again. Video, on its own encoder, was unaffected.
 *
 * The fake encodes exactly that rule; jsdom has no WebCodecs.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CALL_KIND_AUDIO } from '@/types/p2p-commands';
import type { WireFrame } from '../frame-codec';
import type { SendEncoder as SendEncoderType } from '../send-encoder';

interface Format { sampleRate: number; numberOfChannels: number }

class ChromeLikeAudioEncoder {
  static instances: ChromeLikeAudioEncoder[] = [];
  state: string = 'unconfigured';
  config: Format | null = null;
  constructor(private readonly init: { output: (chunk: unknown) => void; error: (error: unknown) => void }) {
    ChromeLikeAudioEncoder.instances.push(this);
  }
  configure(config: Format): void { this.config = config; this.state = 'configured'; }
  encode(data: Format & { timestamp: number }): void {
    const config: Format | null = this.config;
    if (!config || data.sampleRate !== config.sampleRate || data.numberOfChannels !== config.numberOfChannels) {
      this.state = 'closed';
      queueMicrotask(() => this.init.error(new DOMException('Input audio buffer is incompatible with codec parameters', 'EncodingError')));
      return;
    }
    this.init.output({ timestamp: data.timestamp, byteLength: 2, copyTo: (dst: Uint8Array): void => dst.set([1, 2]) });
  }
  close(): void { this.state = 'closed'; }
}

function microphone(format: Format, timestamp: number): AudioData {
  return { ...format, timestamp, close: (): void => {} } as unknown as AudioData;
}

beforeEach(() => {
  ChromeLikeAudioEncoder.instances = [];
  vi.stubGlobal('AudioEncoder', ChromeLikeAudioEncoder);
});
afterEach(() => { vi.unstubAllGlobals(); });

async function sendTwentyMs(format: Format, count: number, sent: WireFrame[], at: number = 0): Promise<void> {
  const { SendEncoder } = await import('../send-encoder');
  const sender: SendEncoderType = new SendEncoder((frame: WireFrame) => sent.push(frame), () => {});
  for (let i: number = 0; i < count; i += 1) {
    sender.encodeAudio(microphone(format, at + i * 20_000));
    await Promise.resolve();
  }
}

describe('audio from a microphone that is not 48 kHz mono', () => {
  it('is sent from a 44.1 kHz stereo device', async () => {
    const sent: WireFrame[] = [];
    await sendTwentyMs({ sampleRate: 44_100, numberOfChannels: 2 }, 10, sent);
    expect(sent.filter((f) => f.kind === CALL_KIND_AUDIO), 'the peer sees video and hears nothing').toHaveLength(10);
  });

  it('keeps flowing when the device changes mid-call', async () => {
    const { SendEncoder } = await import('../send-encoder');
    const sent: WireFrame[] = [];
    const sender: SendEncoderType = new SendEncoder((frame: WireFrame) => sent.push(frame), () => {});
    sender.encodeAudio(microphone({ sampleRate: 48_000, numberOfChannels: 1 }, 0));
    await Promise.resolve();
    // A headset plugged in: a different rate from the next frame on.
    sender.encodeAudio(microphone({ sampleRate: 16_000, numberOfChannels: 1 }, 20_000));
    await Promise.resolve();

    expect(sent).toHaveLength(2);
    expect(ChromeLikeAudioEncoder.instances.map((e) => e.config?.sampleRate)).toEqual([48_000, 16_000]);
    expect(ChromeLikeAudioEncoder.instances[0].state, 'the old encoder was left open').toBe('closed');
  });

  it('builds one encoder for a steady microphone, not one per frame', async () => {
    const sent: WireFrame[] = [];
    await sendTwentyMs({ sampleRate: 48_000, numberOfChannels: 1 }, 5, sent);
    expect(ChromeLikeAudioEncoder.instances).toHaveLength(1);
  });
});

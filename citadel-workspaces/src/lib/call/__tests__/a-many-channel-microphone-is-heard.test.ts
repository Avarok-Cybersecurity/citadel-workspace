/**
 * Field report, 2026-12-18: the far side saw this person's video and screen and heard nothing,
 * whoever placed the call; this person's speaking ring moved as they talked.
 *
 * Reproduced in Chromium by the call harness (scripts/check-call-media.mjs, CALL_MICS): a
 * microphone of four or six channels sent no audio frame at all, while one or two channels at
 * any rate were heard. Chrome's Opus encoder takes one or two channels and refuses more,
 * asynchronously, with NotSupportedError; the encoder was configured from the device's format,
 * so every block rebuilt it the same way and was refused again. The speaking ring reads one
 * plane of the same block, which is why it moved.
 *
 * The fakes are the WebCodecs boundary, which jsdom lacks: an encoder with Chrome's channel rule
 * and Chrome's mismatch rule, and AudioData blocks that hold real samples per plane.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CALL_KIND_AUDIO } from '@/types/p2p-commands';
import type { WireFrame } from '../frame-codec';
import { mixToMono } from '../audio-downmix';
import type { SendEncoder as SendEncoderType } from '../send-encoder';
import { ChromeLikeAudioEncoder, FakeAudioData, type Format } from './chrome-like-audio';

const FRAMES: number = 960;

/** A voice on input one; the other inputs of the device are silent. */
function microphone(channels: number, timestamp: number): FakeAudioData {
  const data: Float32Array = new Float32Array(FRAMES * channels);
  for (let i: number = 0; i < FRAMES; i += 1) data[i] = Math.sin(i / 10) * 0.4;
  return new FakeAudioData({ sampleRate: 48_000, numberOfChannels: channels, numberOfFrames: FRAMES, timestamp, data });
}

beforeEach(() => {
  ChromeLikeAudioEncoder.instances = [];
  vi.stubGlobal('AudioEncoder', ChromeLikeAudioEncoder);
  vi.stubGlobal('AudioData', FakeAudioData);
});
afterEach(() => { vi.unstubAllGlobals(); });

async function send(channels: number, count: number): Promise<{ sent: WireFrame[]; errors: Error[]; captured: FakeAudioData[] }> {
  const { SendEncoder } = await import('../send-encoder');
  const sent: WireFrame[] = [];
  const errors: Error[] = [];
  const captured: FakeAudioData[] = [];
  const sender: SendEncoderType = new SendEncoder((frame: WireFrame) => sent.push(frame), () => {}, (error: Error) => errors.push(error));
  for (let i: number = 0; i < count; i += 1) {
    const block: FakeAudioData = microphone(channels, i * 20_000);
    captured.push(block);
    sender.encodeAudio(block as unknown as AudioData);
    await Promise.resolve();
  }
  return { sent, errors, captured };
}

describe('a microphone with more channels than Opus takes', () => {
  for (const channels of [4, 6, 16]) {
    it(`is heard from a ${channels}-channel device`, async () => {
      const { sent, errors } = await send(channels, 10);
      expect(sent.filter((f) => f.kind === CALL_KIND_AUDIO), 'the peer sees video and hears nothing').toHaveLength(10);
      expect(errors).toEqual([]);
      expect(ChromeLikeAudioEncoder.instances).toHaveLength(1);
      expect(ChromeLikeAudioEncoder.instances[0].config?.numberOfChannels).toBe(1);
    });
  }

  it('releases every captured block, the device-format one included', async () => {
    const { captured } = await send(4, 3);
    expect(captured.every((block) => block.closed)).toBe(true);
  });

  it('reports a refused encoder outward, so the call can say so', async () => {
    vi.stubGlobal('AudioEncoder', class extends ChromeLikeAudioEncoder {
      configure(config: Format): void { super.configure({ ...config, numberOfChannels: 3 }); }
    });
    const { sent, errors } = await send(1, 2);
    expect(sent).toHaveLength(0);
    // jsdom's DOMException is not an Error, so the pipeline wraps it; Chrome's keeps its name.
    expect(errors.map((e) => `${e.name} ${e.message}`)).toEqual([expect.stringContaining('NotSupportedError'), expect.stringContaining('NotSupportedError')]);
  });
});

describe('mixing channels to one', () => {
  it('keeps a voice on one input of four at its own level', () => {
    const voice: Float32Array = Float32Array.from({ length: 8 }, (_, i) => (i % 2 === 0 ? 0.5 : -0.5));
    const silent: Float32Array = new Float32Array(8);
    const out: Float32Array = new Float32Array(8);
    mixToMono([voice, silent, silent, silent], out);
    expect([...out]).toEqual([...voice]);
  });

  it('does not double a stereo microphone whose channels carry the same voice', () => {
    const voice: Float32Array = Float32Array.from({ length: 8 }, () => 0.8);
    const out: Float32Array = new Float32Array(8);
    mixToMono([voice, voice], out);
    expect(Math.max(...out)).toBeCloseTo(0.8);
  });

  it('is silence when every input is silent', () => {
    const out: Float32Array = Float32Array.from({ length: 4 }, () => 9);
    mixToMono([new Float32Array(4), new Float32Array(4)], out);
    expect([...out]).toEqual([0, 0, 0, 0]);
  });
});

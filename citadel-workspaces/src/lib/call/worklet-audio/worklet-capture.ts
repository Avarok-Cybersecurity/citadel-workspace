/** The microphone as AudioData, through an audio worklet. */
import { AUDIO_CHANNELS, AUDIO_SAMPLE_RATE } from '../codec-support';
import { debugLog } from '@/lib/debug-config';
import { acquireCallAudio, type CallAudioLease } from './call-audio-context';
import type { CaptureOptions } from './options';

/** 20 ms: one Opus packet, so the encoder never waits for a second chunk. */
const CHUNK_SAMPLES: number = AUDIO_SAMPLE_RATE / 50;
const MICROS: number = 1_000_000;

/** Hand `onAudioData` the samples of `track` until the returned function is called. */
export function pumpMicrophone(track: MediaStreamTrack, onAudioData: (data: AudioData) => void): () => void {
  const lease: CallAudioLease = acquireCallAudio();
  const source: MediaStreamAudioSourceNode = lease.context.createMediaStreamSource(new MediaStream([track]));
  let node: AudioWorkletNode | null = null;
  let stopped: boolean = false;
  let startMicros: number | null = null;
  let samplesSent: number = 0;

  void lease.ready
    .then((): void => {
      if (stopped) return;
      const processorOptions: CaptureOptions = { chunkSamples: CHUNK_SAMPLES };
      node = new AudioWorkletNode(lease.context, 'call-capture', {
        channelCount: AUDIO_CHANNELS,
        channelCountMode: 'explicit',
        processorOptions,
      });
      node.port.onmessage = (event: MessageEvent<Float32Array<ArrayBuffer>>): void => {
        if (stopped) return;
        startMicros ??= performance.now() * 1000;
        const timestamp: number = startMicros + (samplesSent * MICROS) / AUDIO_SAMPLE_RATE;
        samplesSent += event.data.length;
        onAudioData(new AudioData({
          format: 'f32-planar',
          sampleRate: AUDIO_SAMPLE_RATE,
          numberOfChannels: AUDIO_CHANNELS,
          numberOfFrames: event.data.length,
          timestamp: Math.round(timestamp),
          data: event.data,
        }));
      };
      source.connect(node);
      // A node that leads nowhere is not run in every browser. Its output is silence.
      node.connect(lease.context.destination);
    })
    .catch((error: unknown): void => debugLog('Call', 'the microphone worklet did not start', error));

  return (): void => {
    if (stopped) return;
    stopped = true;
    source.disconnect();
    node?.disconnect();
    lease.release();
  };
}

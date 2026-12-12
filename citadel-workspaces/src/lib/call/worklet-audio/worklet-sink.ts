/** Decoded audio as a MediaStream, through an audio worklet. */
import { AUDIO_CHANNELS, AUDIO_SAMPLE_RATE } from '../codec-support';
import { debugLog } from '@/lib/debug-config';
import type { RemoteAudioSink } from '../remote-stream';
import { acquireCallAudio, type CallAudioLease } from './call-audio-context';
import type { PlaybackOptions } from './options';

/** 60 ms held: more than the jitter of a page that is also decoding video. */
const TARGET_SAMPLES: number = (AUDIO_SAMPLE_RATE * 60) / 1000;
/** 200 ms: past this, a conversation starts to overlap. */
const MAX_SAMPLES: number = (AUDIO_SAMPLE_RATE * 200) / 1000;

export function createWorkletAudioSink(): RemoteAudioSink {
  const lease: CallAudioLease = acquireCallAudio();
  const destination: MediaStreamAudioDestinationNode = new MediaStreamAudioDestinationNode(lease.context, {
    channelCount: AUDIO_CHANNELS,
  });
  let node: AudioWorkletNode | null = null;
  let closed: boolean = false;

  void lease.ready
    .then((): void => {
      if (closed) return;
      const processorOptions: PlaybackOptions = {
        targetSamples: TARGET_SAMPLES, maxSamples: MAX_SAMPLES, windowSamples: AUDIO_SAMPLE_RATE,
      };
      node = new AudioWorkletNode(lease.context, 'call-playback', {
        numberOfInputs: 0,
        outputChannelCount: [AUDIO_CHANNELS],
        processorOptions,
      });
      node.connect(destination);
    })
    .catch((error: unknown): void => debugLog('Call', 'the playback worklet did not start', error));

  return {
    stream: destination.stream,
    write(data: AudioData): void {
      try {
        if (node === null) return;
        const samples: Float32Array<ArrayBuffer> = new Float32Array(data.numberOfFrames);
        data.copyTo(samples, { planeIndex: 0, format: 'f32-planar' });
        node.port.postMessage(samples, [samples.buffer]);
      } finally {
        data.close();
      }
    },
    close(): void {
      if (closed) return;
      closed = true;
      node?.disconnect();
      for (const track of destination.stream.getTracks()) track.stop();
      lease.release();
    },
  };
}

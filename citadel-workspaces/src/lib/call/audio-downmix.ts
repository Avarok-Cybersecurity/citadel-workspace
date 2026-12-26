/**
 * The microphone as the call's audio encoder takes it: AUDIO_CHANNELS channels.
 *
 * A device delivers its own channel count whatever getUserMedia asked for. Chrome's Opus encoder
 * takes one or two channels and refuses more (NotSupportedError, asynchronously), and an
 * audio interface, a virtual device or a multi-microphone array delivers four, six or sixteen.
 * The refusal closed the encoder, the next block rebuilt it the same way, and the far side saw
 * the video and heard nothing -- while this side's speaking indicator, which reads one plane,
 * moved as if all was well. Receivers decode AUDIO_CHANNELS, so that is what is sent.
 */
import { AUDIO_CHANNELS } from './codec-support';

/** Below this RMS a channel is an unused input, not part of the voice (about -60 dBFS). */
const SILENT_RMS: number = 0.001;

function rms(samples: Float32Array): number {
  let sum: number = 0;
  for (let i: number = 0; i < samples.length; i += 1) sum += samples[i] * samples[i];
  return samples.length === 0 ? 0 : Math.sqrt(sum / samples.length);
}

/**
 * One channel from several, into `out`.
 *
 * An average over the channels that carry sound: averaging all of them would make a voice on
 * input one of a four-input interface a quarter as loud, and summing would clip a stereo
 * microphone, whose two channels carry the same voice.
 */
export function mixToMono(planes: readonly Float32Array[], out: Float32Array): void {
  const live: Float32Array[] = planes.filter((plane: Float32Array): boolean => rms(plane) >= SILENT_RMS);
  out.fill(0);
  if (live.length === 0) return;
  for (const plane of live) {
    for (let i: number = 0; i < out.length; i += 1) out[i] += plane[i] / live.length;
  }
}

/**
 * `data` with AUDIO_CHANNELS channels: `data` itself when it already has them, otherwise a new
 * block, and then the caller still owns, and must close, `data`.
 */
export function toEncoderChannels(data: AudioData): AudioData {
  if (data.numberOfChannels === AUDIO_CHANNELS) return data;
  const frames: number = data.numberOfFrames;
  const planes: Float32Array[] = [];
  for (let plane: number = 0; plane < data.numberOfChannels; plane += 1) {
    const samples: Float32Array = new Float32Array(frames);
    data.copyTo(samples, { planeIndex: plane, format: 'f32-planar' });
    planes.push(samples);
  }
  const mono: Float32Array<ArrayBuffer> = new Float32Array(frames);
  mixToMono(planes, mono);
  return new AudioData({
    format: 'f32-planar',
    sampleRate: data.sampleRate,
    numberOfChannels: AUDIO_CHANNELS,
    numberOfFrames: frames,
    timestamp: data.timestamp,
    data: mono,
  });
}

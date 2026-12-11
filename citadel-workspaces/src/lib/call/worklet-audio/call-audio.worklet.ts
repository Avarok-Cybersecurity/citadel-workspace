/**
 * The call's two audio worklets, for browsers whose media tracks cannot be read or written
 * directly (Safari, every iPhone browser, Firefox). Runs in the AudioWorkletGlobalScope, whose
 * names the DOM library does not declare.
 */
import { PlayoutBuffer } from './playout-buffer';
import { SampleChunker } from './sample-chunker';
import type { CaptureOptions, PlaybackOptions } from './options';

declare abstract class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(
  name: string,
  processor: new (options: AudioWorkletNodeOptions) => AudioWorkletProcessor,
): void;

/** Posts the microphone's samples to the page in chunks, as transferred Float32Arrays. */
class CallCapture extends AudioWorkletProcessor {
  private readonly chunker: SampleChunker;

  constructor(options: AudioWorkletNodeOptions) {
    super();
    const { chunkSamples } = options.processorOptions as CaptureOptions;
    this.chunker = new SampleChunker(chunkSamples, (chunk) => this.port.postMessage(chunk, [chunk.buffer]));
  }

  process(inputs: Float32Array[][]): boolean {
    const channel: Float32Array | undefined = inputs[0][0];
    if (channel !== undefined) this.chunker.push(channel);
    return true;
  }
}

/** Plays the samples the page posts. */
class CallPlayback extends AudioWorkletProcessor {
  private readonly buffer: PlayoutBuffer;

  constructor(options: AudioWorkletNodeOptions) {
    super();
    const { targetSamples, maxSamples, windowSamples } = options.processorOptions as PlaybackOptions;
    this.buffer = new PlayoutBuffer(targetSamples, maxSamples, windowSamples);
    this.port.onmessage = (event: MessageEvent<Float32Array>): void => this.buffer.push(event.data);
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    this.buffer.pull(outputs[0][0]);
    return true;
  }
}

registerProcessor('call-capture', CallCapture);
registerProcessor('call-playback', CallPlayback);

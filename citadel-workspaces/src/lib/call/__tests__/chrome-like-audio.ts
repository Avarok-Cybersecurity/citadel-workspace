/**
 * WebCodecs audio as Chrome behaves, for tests: jsdom has none.
 *
 * The encoder keeps Chrome's two rules that have each silenced a call: it refuses more than two
 * channels (asynchronously, NotSupportedError), and it fails a block whose format differs from
 * its configuration (EncodingError). Blocks hold real samples, one array per channel.
 */
export interface Format { sampleRate: number; numberOfChannels: number }

export class ChromeLikeAudioEncoder {
  static instances: ChromeLikeAudioEncoder[] = [];
  state: string = 'unconfigured';
  config: Format | null = null;
  constructor(private readonly init: { output: (chunk: unknown) => void; error: (error: unknown) => void }) {
    ChromeLikeAudioEncoder.instances.push(this);
  }
  configure(config: Format): void {
    this.config = config;
    if (config.numberOfChannels > 2) {
      this.state = 'closed';
      queueMicrotask(() => this.init.error(new DOMException('Unsupported channel count', 'NotSupportedError')));
      return;
    }
    this.state = 'configured';
  }
  encode(data: Format & { timestamp: number }): void {
    const config: Format | null = this.config;
    if (this.state !== 'configured' || !config || data.sampleRate !== config.sampleRate || data.numberOfChannels !== config.numberOfChannels) {
      this.state = 'closed';
      queueMicrotask(() => this.init.error(new DOMException('Input audio buffer is incompatible with codec parameters', 'EncodingError')));
      return;
    }
    this.init.output({ timestamp: data.timestamp, byteLength: 2, copyTo: (dst: Uint8Array): void => dst.set([1, 2]) });
  }
  close(): void { this.state = 'closed'; }
}

/** A block of samples, one Float32Array per channel. */
export class FakeAudioData {
  readonly numberOfChannels: number;
  readonly numberOfFrames: number;
  readonly sampleRate: number;
  readonly timestamp: number;
  readonly planes: Float32Array[];
  closed: boolean = false;
  constructor(init: { sampleRate: number; numberOfChannels: number; numberOfFrames: number; timestamp: number; data: Float32Array }) {
    this.sampleRate = init.sampleRate;
    this.numberOfChannels = init.numberOfChannels;
    this.numberOfFrames = init.numberOfFrames;
    this.timestamp = init.timestamp;
    this.planes = Array.from({ length: init.numberOfChannels }, (_, c) => init.data.slice(c * init.numberOfFrames, (c + 1) * init.numberOfFrames));
  }
  copyTo(dst: Float32Array, options: { planeIndex: number }): void { dst.set(this.planes[options.planeIndex]); }
  close(): void { this.closed = true; }
}

/**
 * Gathers the audio graph's 128-sample blocks into the fixed chunks the encoder is given.
 *
 * Pure: the capture worklet feeds it. Every chunk is a buffer of its own, so the caller may
 * transfer it away.
 */
export class SampleChunker {
  private chunk: Float32Array;
  private filled: number = 0;

  constructor(
    private readonly chunkSamples: number,
    private readonly emit: (chunk: Float32Array) => void,
  ) {
    this.chunk = new Float32Array(chunkSamples);
  }

  push(block: Float32Array): void {
    let from: number = 0;
    while (from < block.length) {
      const part: Float32Array = block.subarray(from, from + this.chunkSamples - this.filled);
      this.chunk.set(part, this.filled);
      this.filled += part.length;
      from += part.length;
      if (this.filled < this.chunkSamples) return;
      this.emit(this.chunk);
      this.chunk = new Float32Array(this.chunkSamples);
      this.filled = 0;
    }
  }
}

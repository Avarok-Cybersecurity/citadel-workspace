/**
 * Decoded speech waiting to be played, smoothed against uneven arrival.
 *
 * Pure: the audio worklet feeds it and drains it. It holds its first `targetSamples` before
 * playing, so one late packet does not click; plays silence when it runs dry and then gathers the
 * target again; and past `maxSamples` drops the OLDEST down to the target, because in a
 * conversation sound that is late is worth less than sound that is current.
 *
 * A burst that stays below `maxSamples` would otherwise delay the rest of the call by what it
 * brought. So what was held at the LOWEST point of each `windowSamples` played, beyond the target,
 * is dropped too: the window just showed that nothing needed it.
 */
export class PlayoutBuffer {
  private readonly chunks: Float32Array[] = [];
  /** Samples of `chunks[0]` already played. */
  private offset: number = 0;
  private held: number = 0;
  private playing: boolean = false;
  private lowest: number = Infinity;
  private windowPlayed: number = 0;

  constructor(
    private readonly targetSamples: number,
    private readonly maxSamples: number,
    private readonly windowSamples: number,
  ) {}

  get heldSamples(): number {
    return this.held;
  }

  push(samples: Float32Array): void {
    this.chunks.push(samples);
    this.held += samples.length;
    if (this.held > this.maxSamples) this.skip(this.held - this.targetSamples);
    if (this.held >= this.targetSamples) this.playing = true;
  }

  /** Fill `out`, with silence where there is nothing to play. */
  pull(out: Float32Array): void {
    let filled: number = 0;
    while (this.playing && filled < out.length) {
      const chunk: Float32Array | undefined = this.chunks[0];
      if (chunk === undefined) {
        this.playing = false;
        break;
      }
      const part: Float32Array = chunk.subarray(this.offset, this.offset + out.length - filled);
      out.set(part, filled);
      filled += part.length;
      this.skip(part.length);
    }
    out.fill(0, filled);
    this.dropStandingDelay(out.length);
  }

  private dropStandingDelay(played: number): void {
    this.lowest = Math.min(this.lowest, this.held);
    this.windowPlayed += played;
    if (this.windowPlayed < this.windowSamples) return;
    if (this.playing && this.lowest > this.targetSamples) this.skip(this.lowest - this.targetSamples);
    this.lowest = Infinity;
    this.windowPlayed = 0;
  }

  private skip(samples: number): void {
    this.held -= samples;
    let left: number = samples;
    while (left > 0) {
      const available: number = this.chunks[0].length - this.offset;
      if (left < available) {
        this.offset += left;
        return;
      }
      left -= available;
      this.chunks.shift();
      this.offset = 0;
    }
  }
}

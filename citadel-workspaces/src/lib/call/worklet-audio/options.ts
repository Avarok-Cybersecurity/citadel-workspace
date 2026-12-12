/** What the page gives each audio worklet when it makes one. */
export interface CaptureOptions {
  chunkSamples: number;
}

export interface PlaybackOptions {
  /** Held before playing, and after running dry: what absorbs uneven arrival. */
  targetSamples: number;
  /** Past this the oldest sound is dropped, so delay cannot build up. */
  maxSamples: number;
  /** How much is played between checks for delay that a burst left standing. */
  windowSamples: number;
}

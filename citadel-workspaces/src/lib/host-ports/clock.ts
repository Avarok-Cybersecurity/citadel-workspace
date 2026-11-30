/** Time as a port: what timers and pacing run on, so code that waits can be tested without waiting. */
export interface Clock {
  now(): number;
  /** Runs `fn` once after `ms`; the returned function cancels it. */
  after(ms: number, fn: () => void): () => void;
}

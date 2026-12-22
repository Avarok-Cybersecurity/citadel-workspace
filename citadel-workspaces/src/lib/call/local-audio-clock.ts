/**
 * Decoded sound, stamped on this page's clock before it is played.
 *
 * A decoded block carries the timestamp its sender's microphone gave it, and Chromium stamps a
 * microphone with the age of the sender's page. An audio element playing a track generator's
 * audio reads that timestamp on the LISTENER's page clock and holds a block stamped ahead of it
 * until its time comes. So a person whose tab had been open longer than the listener's was
 * stamped in the listener's future for good and was never heard, while every counter read
 * healthy: sent, received, decoded, no error, the element playing. One direction only, and which
 * one depended on who had opened or reloaded their tab last.
 *
 * Measured in Chrome 159 over the call's own chain (Opus encode, the wire timestamp, decode, track
 * generator, audio element, the rendered output read back): a sender page the same age or younger
 * is heard; one 10 s, 30 s or 600 s older is silent throughout. Chrome 147 plays all of them.
 *
 * Whose clock stamped a block is not the listener's to trust, so the listener stamps it again:
 * where the last block ended, and never ahead of its own clock.
 */

/** This page's clock in microseconds: what the browser stamps a microphone's blocks with. */
export function pageClockMicros(): number {
  return performance.now() * 1000;
}

export interface LocalStamps {
  /** The timestamp for the next block of `frames` at `sampleRate`, in microseconds. */
  next(frames: number, sampleRate: number): number;
}

/**
 * One stream's timeline on the local clock. Blocks follow one another by their own length, so
 * loss leaves the timeline behind the clock, which plays; blocks arriving faster than they last
 * (a burst after a stall) would carry it ahead of the clock, which does not, so it is held there.
 * It never steps forward to catch up: a renderer that follows a stream's own timeline plays a
 * forward step as that much silence.
 */
export function createLocalStamps(nowMicros: () => number): LocalStamps {
  let expected: number | null = null;
  return {
    next(frames: number, sampleRate: number): number {
      const now: number = nowMicros();
      const stamp: number = expected === null ? now : Math.min(expected, now);
      expected = stamp + (frames * 1_000_000) / sampleRate;
      return Math.round(stamp);
    },
  };
}

/** `data`'s samples in a new block stamped `timestamp`; `data` is closed. */
export function restamped(data: AudioData, timestamp: number): AudioData {
  const format: AudioSampleFormat | null = data.format;
  if (format === null) return data;
  const planes: number = format.endsWith('-planar') ? data.numberOfChannels : 1;
  const sizes: number[] = [];
  for (let plane: number = 0; plane < planes; plane += 1) sizes.push(data.allocationSize({ planeIndex: plane }));
  const samples: Uint8Array<ArrayBuffer> = new Uint8Array(sizes.reduce((sum: number, size: number): number => sum + size, 0));
  let offset: number = 0;
  for (let plane: number = 0; plane < planes; plane += 1) {
    data.copyTo(samples.subarray(offset, offset + sizes[plane]), { planeIndex: plane });
    offset += sizes[plane];
  }
  const stamped: AudioData = new AudioData({
    format, sampleRate: data.sampleRate, numberOfFrames: data.numberOfFrames, numberOfChannels: data.numberOfChannels, timestamp, data: samples,
  });
  data.close();
  return stamped;
}

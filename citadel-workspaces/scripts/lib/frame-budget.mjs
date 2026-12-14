/**
 * Whether measured frames kept a display's pace. The one place a frame time becomes a verdict.
 *
 * requestAnimationFrame deltas jitter around a vsync: a frame that met it reads 16.5 ms or
 * 16.8 ms at 60 Hz, never exactly 16.67. A limit placed at the frame period is therefore decided
 * by that jitter and not by the code under test. check:cdoc-scroll-perf compared its p95 raw
 * against 16.8 ms, 0.13 ms above a frame; three merge-queue runs printed 16.8 and passed, the
 * fourth read a few hundredths more and failed with 0.5% of its frames dropped (limit 5%).
 *
 * So a frame is long only when it MISSED its vsync: when it took more than a period plus
 * JITTER_MS. Every statistic is judged by that rule, never against a bare number of
 * milliseconds; check-timing-limits-allow-for-jitter.mjs fails a gate that writes one.
 */

/** How far a frame that met its vsync is seen to stray from the period. */
export const JITTER_MS = 1;

/** One frame at `hz`. */
export const framePeriodMs = (hz) => 1000 / hz;

/** A frame that missed its vsync at `hz`. */
export const isLongFrame = (ms, hz) => ms > framePeriodMs(hz) + JITTER_MS;

/** The value at quantile `q` of `sorted` (ascending). */
export const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];

/**
 * @param {number[]} frames frame deltas in milliseconds, in order
 * @param {{ hz: number, maxLongShare: number }} budget the display's rate, and the share of frames allowed to miss it
 * @returns {{ ok: boolean, long: number, share: number, median: number, p95: number, max: number, p95Limit: number, why: string[] }}
 */
export function paceVerdict(frames, { hz, maxLongShare }) {
  if (frames.length === 0) throw new Error('no frames were measured, so there is no pace to judge');
  const sorted = [...frames].sort((x, y) => x - y);
  const long = frames.filter((ms) => isLongFrame(ms, hz)).length;
  const share = long / frames.length;
  const p95 = quantile(sorted, 0.95);
  const p95Limit = framePeriodMs(hz) + JITTER_MS;
  const why = [];
  if (share > maxLongShare) why.push(`${(100 * share).toFixed(1)}% of frames missed their vsync (limit ${100 * maxLongShare}%)`);
  if (isLongFrame(p95, hz)) why.push(`the p95 frame missed its vsync (${p95.toFixed(2)} ms, limit ${p95Limit.toFixed(2)})`);
  return { ok: why.length === 0, long, share, median: quantile(sorted, 0.5), p95, max: sorted[sorted.length - 1], p95Limit, why };
}

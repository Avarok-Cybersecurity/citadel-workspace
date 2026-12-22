/**
 * Whether a stream of sound levels has gone silent for long enough to say so.
 *
 * A capture that hands over zeros -- from the device, the system, or this app's own capture path --
 * delivers the same thing whatever the cause: well-formed blocks, encoded, sent, decoded and
 * played, every one of them zero. Every counter in the call's health readout then reads healthy,
 * and the person nobody can hear is the one person who cannot tell. This rule is that evidence.
 *
 * Pure: levels and times in, a verdict out. Fed once per audio block (the microphone's, or a
 * peer's decoded sound), read once a second by the health readout.
 */

export interface SilenceRule {
  /** RMS below which a block counts as silence. */
  silentBelowRms: number;
  /** How long every block must stay below it before the stream counts as silent. */
  sustainedMs: number;
  /** A verdict on blocks older than this is no verdict: the stream stopped, which is another fault. */
  staleAfterMs: number;
}

/**
 * The rule for a call's sound.
 *
 * 1e-5 (-100 dBFS), from measurement in Chromium 159 with the call's own constraints: a working
 * microphone in a quiet room, after noise suppression, reads a median block RMS of 4.4e-4 -- below
 * 5e-4 in 294 blocks of 301 -- so any threshold near there would call everyone who is not talking
 * silent. Dead capture reads orders lower: a phase-cancelled stereo device 8e-7, a disabled track
 * exactly 0. Six seconds: long past any pause between sentences, short enough to say so while the
 * person is still wondering.
 */
export const CALL_SILENCE_RULE: SilenceRule = {
  silentBelowRms: 0.00001,
  sustainedMs: 6_000,
  staleAfterMs: 2_000,
};

export interface SilenceWatch {
  /** When the current unbroken run of silent blocks began; null while there is none. */
  quietSince: number | null;
  /** When the last block arrived; null before the first. */
  lastBlockAt: number | null;
}

export const NO_SILENCE_WATCHED: SilenceWatch = { quietSince: null, lastBlockAt: null };

/**
 * One block's level. `muted` is a mute this app applied: its blocks are zeros by design, so they
 * neither count as silence nor carry a silence across the unmute.
 */
export function observeLevel(watch: SilenceWatch, level: number, at: number, muted: boolean, rule: SilenceRule): SilenceWatch {
  if (muted || level >= rule.silentBelowRms) return { quietSince: null, lastBlockAt: at };
  return { quietSince: watch.quietSince ?? at, lastBlockAt: at };
}

export function isSustainedSilence(watch: SilenceWatch, now: number, rule: SilenceRule): boolean {
  if (watch.quietSince === null || watch.lastBlockAt === null) return false;
  if (now - watch.lastBlockAt > rule.staleAfterMs) return false;
  return now - watch.quietSince >= rule.sustainedMs;
}

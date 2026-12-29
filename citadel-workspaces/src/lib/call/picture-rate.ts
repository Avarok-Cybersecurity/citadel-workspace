/**
 * How large a picture the links of a call carry, in what the agents say of them.
 *
 * An agent that is told by the far end what arrives knows what the link delivers and how long it
 * holds what it is given, well before frames are lost. It says how many bits a second the picture
 * may take there, and the ladder steps to the largest picture that fits: down at once, up one step
 * at a time once the larger one has fitted for a while.
 *
 * One picture is encoded for everybody in the call, so the thinnest link decides.
 */
import { AUDIO_ONLY_RUNG, CLIMB_AFTER_MS, QUALITY_LADDER, type CongestionState } from './congestion';

/** An agent repeats itself every two seconds; one that has not for this long says nothing. */
const RATE_LIFE_MS: number = 6_000;
/** An encoder overshoots its target, and a link carries a little less than it did. */
const SHARE_USED: number = 0.9;
/** The most that a step up which keeps failing may make the next one wait. */
export const MAX_CLIMB_AFTER_MS: number = 60_000;
/** A step down within this long of a step up means the step up was early. */
const EARLY_MS: number = 30_000;

/** What each peer's link takes of the picture, as last told. */
export class PictureRates {
  private readonly told: Map<bigint, { bitsPerSecond: number; at: number }> = new Map<bigint, { bitsPerSecond: number; at: number }>();

  tell(peerCid: bigint, bitsPerSecond: number, now: number): void {
    this.told.set(peerCid, { bitsPerSecond, at: now });
  }

  knows(peerCid: bigint, now: number): boolean {
    const last: { at: number } | undefined = this.told.get(peerCid);
    return last !== undefined && now - last.at < RATE_LIFE_MS;
  }

  /** What the thinnest link takes; null when no agent says. */
  least(now: number): number | null {
    const fresh: number[] = [...this.told.values()].filter((last) => now - last.at < RATE_LIFE_MS).map((last) => last.bitsPerSecond);
    return fresh.length === 0 ? null : Math.min(...fresh);
  }
}

/** The largest picture that fits, of one that takes `fullBitsPerSecond` at its best. */
export function rungThatFits(bitsPerSecond: number, fullBitsPerSecond: number): number {
  const rung: number = QUALITY_LADDER.findIndex((level) => level.bitrateScale * fullBitsPerSecond <= bitsPerSecond * SHARE_USED);
  return rung === -1 ? AUDIO_ONLY_RUNG : rung;
}

/** A link says that the picture of `fits` is the largest it takes. */
export function applyRate(state: CongestionState, fits: number, now: number): CongestionState {
  if (fits > state.rung) {
    const early: boolean = now - state.lastClimbAt < EARLY_MS;
    const climbAfterMs: number = early ? Math.min(state.climbAfterMs * 2, MAX_CLIMB_AFTER_MS) : CLIMB_AFTER_MS;
    return { ...state, rung: fits, cleanStreak: 0, climbAfterMs, fitsSince: null };
  }
  if (fits === state.rung) return { ...state, fitsSince: null };
  const fitsSince: number = state.fitsSince ?? now;
  if (now - fitsSince < state.climbAfterMs) return { ...state, fitsSince };
  return { ...state, rung: state.rung - 1, cleanStreak: 0, lastClimbAt: now, fitsSince: now };
}

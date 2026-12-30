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
import { AUDIO_ONLY_RUNG, CLIMB_AFTER_MS, INITIAL_CONGESTION, QUALITY_LADDER, climbWasEarly, longerWait, type CongestionState } from './congestion';

/** An agent repeats itself every two seconds; one that has not for this long says nothing. */
const RATE_LIFE_MS: number = 6_000;
/** An encoder overshoots its target, and a link carries a little less than it did. */
const SHARE_USED: number = 0.9;

/** What each peer's link takes of the picture, as last told. */
export class PictureRates {
  private readonly told: Map<bigint, { bitsPerSecond: number; at: number }> = new Map<bigint, { bitsPerSecond: number; at: number }>();

  tell(peerCid: bigint, bitsPerSecond: number, now: number): void {
    this.told.set(peerCid, { bitsPerSecond, at: now });
  }

  /** What was told of the link to this peer says nothing of the one that carries the call now. */
  forget(peerCid: bigint): void { this.told.delete(peerCid); }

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

/** A picture that went off this soon after it started anew on a route: the route does not carry one. */
const START_FAILED_MS: number = 30_000;
/** For how long after that a return to the same route starts nothing anew. */
const NO_NEW_START_MS: number = 60_000;

/**
 * Which route carries the call to each peer, and whether the picture starts anew on it.
 *
 * What was lost on a route that is gone says nothing of the next one, and an agent says a route
 * changed whether or not the media session was opened again for it.
 */
export class PictureRoutes {
  private readonly current: Map<bigint, { path: string; since: number }> = new Map<bigint, { path: string; since: number }>();
  private readonly failed: Map<bigint, Map<string, number>> = new Map<bigint, Map<string, number>>();

  /** The agent says which path carries the call; true when the picture is to start anew there. */
  changed(peerCid: bigint, path: string, now: number): boolean {
    if (this.current.get(peerCid)?.path === path) return false;
    this.current.set(peerCid, { path, since: now });
    const failedAt: number | undefined = this.failed.get(peerCid)?.get(path);
    return failedAt === undefined || now - failedAt >= NO_NEW_START_MS;
  }

  pictureOff(now: number): void {
    for (const [peerCid, { path, since }] of this.current) {
      if (now - since >= START_FAILED_MS) continue;
      const paths: Map<string, number> = this.failed.get(peerCid) ?? new Map<string, number>();
      this.failed.set(peerCid, paths.set(path, now));
    }
  }
}

/** The picture as a call starts it, or what the other links of the call take: `least`, if any says. */
function startAnew(least: number | null, fullBitsPerSecond: number): CongestionState {
  return { ...INITIAL_CONGESTION, rung: least === null ? INITIAL_CONGESTION.rung : rungThatFits(least, fullBitsPerSecond) };
}

/**
 * Another route carries the call to one peer. Only what its old line caused is undone: while one of
 * `others` tells no rate, the picture may be small for that one, and becomes no larger for this.
 */
export function onNewRoute(state: CongestionState, rates: PictureRates, others: readonly bigint[], fullBitsPerSecond: number, now: number): CongestionState {
  const anew: CongestionState = startAnew(rates.least(now), fullBitsPerSecond);
  if (others.every((cid) => rates.knows(cid, now))) return anew;
  return { ...state, rung: Math.max(state.rung, anew.rung) };
}

/** The largest picture that fits, of one that takes `fullBitsPerSecond` at its best. */
export function rungThatFits(bitsPerSecond: number, fullBitsPerSecond: number): number {
  const rung: number = QUALITY_LADDER.findIndex((level) => level.bitrateScale * fullBitsPerSecond <= bitsPerSecond * SHARE_USED);
  return rung === -1 ? AUDIO_ONLY_RUNG : rung;
}

/** A link says that the picture of `fits` is the largest it takes. */
export function applyRate(state: CongestionState, fits: number, now: number): CongestionState {
  if (fits > state.rung) {
    const climbAfterMs: number = climbWasEarly(state, now) ? longerWait(state) : CLIMB_AFTER_MS;
    return { ...state, rung: fits, cleanStreak: 0, climbAfterMs, fitsSince: null };
  }
  if (fits === state.rung) return { ...state, fitsSince: null };
  const fitsSince: number = state.fitsSince ?? now;
  if (now - fitsSince < state.climbAfterMs) return { ...state, fitsSince };
  return { ...state, rung: state.rung - 1, cleanStreak: 0, lastClimbAt: now, fitsSince: now };
}

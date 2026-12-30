/**
 * Sender-side quality adaptation.
 *
 * The transport under a call is a lossy UDP channel, so congestion shows up as
 * loss and latency rather than backpressure — nothing upstream will ever tell
 * the encoder to slow down. If the sender does not react, it keeps pushing
 * 1.2 Mbps into a link that cannot carry it and the call degrades until it is
 * unusable, rather than gracefully getting smaller.
 *
 * The ladder here is deliberately coarse. Fine-grained rate control needs
 * measurements this transport does not expose, and a controller that reacts to
 * noise oscillates, which looks far worse than one that steps.
 */

export interface QualityReport {
  /** Fraction of frames the receiver never saw, 0..1. */
  lossRate: number;
  /** How far behind the receiver's playout is, milliseconds. */
  playoutDelayMs: number;
}

/**
 * What one report says about the link, before the ladder decides anything.
 *
 * Split from the ladder because there are two honest ways to reach this verdict
 * and only one ladder. The transport does not expose loss or playout delay
 * today, so the live path derives the verdict from the receiver's own gap-based
 * quality judgement — thresholds that were already tuned against this exact
 * signal for the participant tiles. Inventing a loss rate to feed the numeric
 * path instead would have been a number nothing measured.
 */
export type LinkVerdict = 'struggling' | 'holding' | 'clean';

/** The verdict from measured loss and delay, once a transport reports them. */
export function verdictFromMetrics(report: QualityReport): LinkVerdict {
  if (report.lossRate > LOSS_DEGRADE || report.playoutDelayMs > DELAY_DEGRADE_MS) {
    return 'struggling';
  }
  if (report.lossRate <= LOSS_RECOVER && report.playoutDelayMs <= DELAY_RECOVER_MS) {
    return 'clean';
  }
  return 'holding';
}

/**
 * The verdict from what the far side's receiver makes of our stream.
 *
 * 'lost' is deliberately NOT struggling. It means no frames at all for twelve
 * seconds, which is as likely to be a peer who muted and closed their camera as
 * a failing link — degrading our encoder on that evidence would punish the
 * common case.
 */
export function verdictFromLink(link: 'good' | 'fair' | 'poor' | 'lost'): LinkVerdict {
  if (link === 'poor') return 'struggling';
  if (link === 'good') return 'clean';
  return 'holding';
}

export interface QualityLevel {
  /** Multiplier applied to the profile's target bitrate. */
  bitrateScale: number;
  /** Frames per second to encode at. */
  framerate: number;
  /** Vertical resolution to scale to before encoding. */
  height: number;
  /** What the UI tells the user, when it is worth telling them. */
  label: 'good' | 'reduced' | 'poor';
}

/**
 * Rungs from best to worst. Video degrades; audio never appears here because it
 * is 32 kbps and must survive everything — a call with bad video is a call, a
 * call with bad audio is not.
 */
export const QUALITY_LADDER: readonly QualityLevel[] = [
  { bitrateScale: 1.0, framerate: 30, height: 720, label: 'good' },
  { bitrateScale: 0.66, framerate: 30, height: 540, label: 'reduced' },
  { bitrateScale: 0.42, framerate: 20, height: 540, label: 'reduced' },
  { bitrateScale: 0.25, framerate: 15, height: 360, label: 'poor' },
  { bitrateScale: 0.14, framerate: 10, height: 240, label: 'poor' },
  // A quarter of 240p's pixels, so a keyframe -- the frame that holds a lossy
  // link longest -- is about a quarter the size.
  { bitrateScale: 0.07, framerate: 8, height: 180, label: 'poor' },
];

/**
 * Below the ladder: video paused, audio only. A link that cannot carry the
 * smallest picture loses the audio too if video keeps competing for it, which
 * is what 5% loss over the agent's SCTP did (frames waited for room and were
 * dropped as late).
 */
export const AUDIO_ONLY_RUNG: number = QUALITY_LADDER.length;

// Clean reports ride the heartbeat, one every five seconds, so these read as
// 30 s, 2 min, 75 s and 5 min.
/** Clean reports before video comes back after a pause, at first. */
export const PAUSED_RECOVERY_STREAK: number = 6;
/** The most a pause that keeps coming back may make the next resume wait. */
export const MAX_PAUSED_RECOVERY_STREAK: number = 24;
/** A pause within this many reports of a resume means the resume was early. */
export const FLAP_REPORTS: number = 15;
/** This many reports without a pause and the wait for a resume is back to its start. */
export const STABLE_REPORTS: number = 60;
/**
 * The agent says it dropped frames once per run, but late audio is said with
 * every frame after it; one step per second keeps a single bad second from
 * falling through the whole ladder, while a link that stays bad still gets
 * to audio only in a few seconds.
 */
export const DROP_STEP_SPACING_MS: number = 1_000;

/** Loss above this means the link cannot carry what we are sending. */
const LOSS_DEGRADE: number = 0.05;
/** Sustained delay above this means we are queuing, not just jittering. */
const DELAY_DEGRADE_MS: number = 250;
/** Only climb back when things are genuinely clean. */
const LOSS_RECOVER: number = 0.01;
const DELAY_RECOVER_MS: number = 120;

/**
 * Consecutive clean reports required before improving.
 *
 * Asymmetric on purpose: drop immediately, recover slowly. A link that just
 * failed will usually fail again, and oscillating between rungs is more
 * visually disruptive than sitting one rung lower than strictly necessary.
 */
export const RECOVERY_STREAK: number = 5;

/** How long the next larger picture must have fitted what the agent says before it is tried. */
export const CLIMB_AFTER_MS: number = 5_000;
/** The most that a step up which keeps failing may make the next one wait. */
export const MAX_CLIMB_AFTER_MS: number = 60_000;
/** A step down within this long of a step up means the step up was early. */
const EARLY_MS: number = 30_000;

export interface CongestionState {
  rung: number;
  cleanStreak: number;
  /** Clean reports needed to leave audio only; doubles each time a resume proves early. */
  resumeAfter: number;
  /** Reports since video last came back from a pause. */
  sinceResume: number;
  /** When a drop the agent reported last stepped the ladder down. */
  lastDropStepAt: number;
  /** Since when a larger picture has fitted what the agent says; see picture-rate.ts. */
  fitsSince: number | null;
  /** When the picture last became larger for it, and how long the next step waits. */
  lastClimbAt: number;
  climbAfterMs: number;
}

export const INITIAL_CONGESTION: CongestionState = {
  rung: 0,
  cleanStreak: 0,
  resumeAfter: PAUSED_RECOVERY_STREAK,
  sinceResume: STABLE_REPORTS,
  lastDropStepAt: Number.NEGATIVE_INFINITY,
  fitsSince: null,
  lastClimbAt: Number.NEGATIVE_INFINITY,
  climbAfterMs: CLIMB_AFTER_MS,
};

/** The agent dropped frames the link did not take: a step down, at most one per spacing. */
export function applyDrop(state: CongestionState, now: number): CongestionState {
  if (now - state.lastDropStepAt < DROP_STEP_SPACING_MS) return state;
  const down: CongestionState = { ...applyReport(state, 'struggling'), lastDropStepAt: now, fitsSince: null };
  if (!climbWasEarly(state, now)) return down;
  // Once for each climb, however many steps down follow it.
  return { ...down, climbAfterMs: longerWait(state), lastClimbAt: Number.NEGATIVE_INFINITY };
}

/** The picture became larger only just now: too large, if it becomes smaller again. */
export function climbWasEarly(state: CongestionState, now: number): boolean {
  return now - state.lastClimbAt < EARLY_MS;
}

export function longerWait(state: CongestionState): number {
  return Math.min(state.climbAfterMs * 2, MAX_CLIMB_AFTER_MS);
}

/** Whether video is paused for the link: audio only. */
export function videoPaused(state: CongestionState): boolean {
  return state.rung >= AUDIO_ONLY_RUNG;
}

export function applyReport(previous: CongestionState, verdict: LinkVerdict): CongestionState {
  const state: CongestionState = settle(previous);

  if (verdict === 'struggling') {
    const rung: number = Math.min(state.rung + 1, AUDIO_ONLY_RUNG);
    const pausing: boolean = rung === AUDIO_ONLY_RUNG && !videoPaused(state);
    // Paused again soon after coming back: the link was not ready, so the next
    // resume waits longer. This is the hysteresis that keeps video from flapping.
    const early: boolean = pausing && state.sinceResume < FLAP_REPORTS;
    const resumeAfter: number = early
      ? Math.min(state.resumeAfter * 2, MAX_PAUSED_RECOVERY_STREAK)
      : state.resumeAfter;
    return { ...state, rung, cleanStreak: 0, resumeAfter };
  }

  if (verdict !== 'clean') {
    // In between: hold. Neither bad enough to drop nor good enough to climb,
    // and reacting to the middle is what makes controllers oscillate.
    return { ...state, cleanStreak: 0 };
  }

  const cleanStreak: number = state.cleanStreak + 1;
  const needed: number = videoPaused(state) ? state.resumeAfter : RECOVERY_STREAK;
  if (cleanStreak >= needed && state.rung > 0) {
    const sinceResume: number = videoPaused(state) ? 0 : state.sinceResume;
    return { ...state, rung: state.rung - 1, cleanStreak: 0, sinceResume };
  }
  return { ...state, cleanStreak };
}

/** One more report since the last resume; a long enough calm forgets early resumes. */
function settle(state: CongestionState): CongestionState {
  if (videoPaused(state)) return state;
  const sinceResume: number = Math.min(state.sinceResume + 1, STABLE_REPORTS);
  const resumeAfter: number = sinceResume >= STABLE_REPORTS ? PAUSED_RECOVERY_STREAK : state.resumeAfter;
  return { ...state, sinceResume, resumeAfter };
}

export function levelFor(state: CongestionState): QualityLevel {
  return QUALITY_LADDER[Math.min(state.rung, QUALITY_LADDER.length - 1)];
}

/**
 * Whether a frame should be dropped before it is even encoded.
 *
 * The cheapest frame is the one never encoded. Under congestion, dropping
 * non-keyframes at the source keeps the stream decodable — dropping a keyframe
 * would corrupt everything after it until the next one.
 */
export function shouldDropFrame(
  state: Pick<CongestionState, 'rung'>,
  isKeyframe: boolean,
  queuedFrames: number,
): boolean {
  // Paused: nothing of the picture goes, keyframes included.
  if (state.rung >= AUDIO_ONLY_RUNG) return true;
  if (isKeyframe) return false;
  if (state.rung === 0) return queuedFrames > 8;
  // The worse the link, the shorter the queue we tolerate: a long queue is
  // latency the user feels as delay in the conversation.
  return queuedFrames > Math.max(1, 8 - state.rung * 2);
}

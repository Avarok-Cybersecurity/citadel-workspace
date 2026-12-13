/**
 * On a link that cannot carry the smallest picture, video gives way to audio,
 * and comes back only after a sustained clean period -- later each time a
 * resume proves early, so it does not flap.
 */
import { describe, it, expect } from 'vitest';
import {
  applyReport,
  shouldDropFrame,
  videoPaused,
  levelFor,
  AUDIO_ONLY_RUNG,
  FLAP_REPORTS,
  INITIAL_CONGESTION,
  MAX_PAUSED_RECOVERY_STREAK,
  PAUSED_RECOVERY_STREAK,
  QUALITY_LADDER,
  RECOVERY_STREAK,
  STABLE_REPORTS,
  type CongestionState,
  type LinkVerdict,
} from '../congestion';

function after(state: CongestionState, verdict: LinkVerdict, times: number): CongestionState {
  let next: CongestionState = state;
  for (let i: number = 0; i < times; i += 1) next = applyReport(next, verdict);
  return next;
}

const paused: CongestionState = after(INITIAL_CONGESTION, 'struggling', AUDIO_ONLY_RUNG);

describe('stepping down', () => {
  it('passes through every picture, the smallest keyframes last, before audio only', () => {
    const lowest: CongestionState = after(INITIAL_CONGESTION, 'struggling', AUDIO_ONLY_RUNG - 1);
    expect(videoPaused(lowest)).toBe(false);
    expect(levelFor(lowest).height).toBeLessThan(QUALITY_LADDER[QUALITY_LADDER.length - 2].height);
    expect(videoPaused(paused)).toBe(true);
  });

  it('sends nothing of the picture while paused, keyframes included', () => {
    expect(shouldDropFrame(paused, true, 0)).toBe(true);
    expect(shouldDropFrame(paused, false, 0)).toBe(true);
  });

  it('is not moved by a link that is merely holding', () => {
    expect(after(paused, 'holding', 100)).toEqual({ ...paused, cleanStreak: 0 });
  });
});

describe('coming back', () => {
  it('needs a longer clean period to leave audio only than to climb a picture rung', () => {
    expect(PAUSED_RECOVERY_STREAK).toBeGreaterThan(RECOVERY_STREAK);
    expect(videoPaused(after(paused, 'clean', PAUSED_RECOVERY_STREAK - 1))).toBe(true);
    const resumed: CongestionState = after(paused, 'clean', PAUSED_RECOVERY_STREAK);
    expect(resumed.rung).toBe(AUDIO_ONLY_RUNG - 1);
  });

  it('starts over when the clean period is broken', () => {
    const almost: CongestionState = after(paused, 'clean', PAUSED_RECOVERY_STREAK - 1);
    const broken: CongestionState = applyReport(almost, 'holding');
    expect(videoPaused(after(broken, 'clean', PAUSED_RECOVERY_STREAK - 1))).toBe(true);
  });

  it('waits twice as long after a resume that was early, up to a ceiling', () => {
    let state: CongestionState = paused;
    let wait: number = PAUSED_RECOVERY_STREAK;
    for (let round: number = 0; round < 6; round += 1) {
      state = after(state, 'clean', wait);
      expect(videoPaused(state)).toBe(false);
      state = after(state, 'struggling', 1);
      expect(videoPaused(state)).toBe(true);
      wait = Math.min(wait * 2, MAX_PAUSED_RECOVERY_STREAK);
      expect(state.resumeAfter).toBe(wait);
    }
  });

  it('keeps the wait when the pause comes long after the resume', () => {
    const resumed: CongestionState = after(paused, 'clean', PAUSED_RECOVERY_STREAK);
    const settled: CongestionState = after(resumed, 'holding', FLAP_REPORTS);
    expect(after(settled, 'struggling', 1).resumeAfter).toBe(PAUSED_RECOVERY_STREAK);
  });

  it('forgets early resumes after a long calm', () => {
    const early: CongestionState = after(after(paused, 'clean', PAUSED_RECOVERY_STREAK), 'struggling', 1);
    expect(early.resumeAfter).toBe(PAUSED_RECOVERY_STREAK * 2);
    const resumed: CongestionState = after(early, 'clean', early.resumeAfter);
    expect(after(resumed, 'holding', STABLE_REPORTS).resumeAfter).toBe(PAUSED_RECOVERY_STREAK);
  });
});

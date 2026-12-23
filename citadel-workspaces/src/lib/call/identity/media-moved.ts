/**
 * What a window does when its agent says the call's media went to another window of its session.
 *
 * Two windows can both answer one call before either hears of the other. The caller takes the
 * first answer and names it; the agent gives the media session to whichever opened last. When
 * those are not the same window, the one the caller named has the call and not its media. So a
 * window the caller named takes the session back, and any other lets the call go: it continues
 * in the window that took it.
 */
import type { CallState } from '../call-state';

export type MovedOutcome = 'retake' | 'stand-down' | 'nothing';

export function onMediaMoved(state: CallState, confirmedHere: boolean): MovedOutcome {
  if (state.status === 'ended' || state.status === 'failed') return 'nothing';
  return confirmedHere ? 'retake' : 'stand-down';
}

/**
 * Saying that the microphone or camera could not be had, and offering to try again where trying
 * again can work.
 *
 * `CaptureFailure.retryable` was set for every failure and read by nothing: a person whose
 * microphone another app held was told so, closed that app, and had to find and press Call again.
 * The toast now carries Retry when the failure is one a second try can get past, the call that
 * failed was one this person placed (an incoming call that could not be answered was declined,
 * and is not theirs to place again), and nothing was captured at all: a call that went ahead
 * without its camera is under way, and placing it again would be a second call.
 *
 * Pure over the toast it is handed (in the app, recoveryToast).
 */
import type { CaptureFailure } from '@/lib/call/media-capture';
import { recovery, type Recovery } from '@/lib/recovery-route/recovery';
import type { RecoveryToastText } from '@/components/recovery-route/recovery-toast';

export type ShowRecovery = (recovery: Recovery, text: RecoveryToastText) => void;

export const CAPTURE_FAILED_TITLE: string = 'Your microphone or camera could not be used';

/** The second try for `failure`, or null when there is none to offer. */
export function retryFor(failure: CaptureFailure, placeAgain: (() => Promise<void>) | null, captured: boolean): (() => Promise<void>) | null {
  return failure.retryable && !captured ? placeAgain : null;
}

export function sayCaptureFailure(failure: CaptureFailure, retry: (() => Promise<void>) | null, show: ShowRecovery): void {
  const text: RecoveryToastText = { title: CAPTURE_FAILED_TITLE, description: failure.message };
  if (retry === null) show(recovery('call.capture-not-had', { dismiss: (): void => undefined }), text);
  else show(recovery('call.capture-failed', { retry }), text);
}

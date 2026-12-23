/**
 * The notice for a microphone or camera that could not be had, and how the call it failed for
 * is placed again.
 *
 * A toast rather than the call stage, which is not mounted when a call fails before it exists.
 * The notice itself, and the rule for when Retry is offered, load with the first failure
 * (capture-failure-toast.ts); this keeps how the call was placed, which only the provider knows.
 */
import { useEffect, useRef, type MutableRefObject } from 'react';
import { recoveryToast } from '@/components/recovery-route/recovery-toast';
import type { CaptureFailure } from '@/lib/call/media-capture';
import type { CallSession } from '@/lib/call/call-session';

/** Set to how the call was placed when this person places one; null for a call they answered. */
export type PlaceAgain = MutableRefObject<(() => Promise<void>) | null>;

export function useCaptureFailureNotice(captureFailure: CaptureFailure | null, sessionRef: MutableRefObject<CallSession | null>): PlaceAgain {
  const placeAgain: PlaceAgain = useRef<(() => Promise<void>) | null>(null);
  useEffect(() => {
    if (!captureFailure) return;
    const captured: boolean = sessionRef.current?.getLocalStream() != null;
    void import('./capture-failure-toast').then(({ retryFor, sayCaptureFailure }): void => sayCaptureFailure(captureFailure, retryFor(captureFailure, placeAgain.current, captured), recoveryToast));
  }, [captureFailure, sessionRef]);
  return placeAgain;
}

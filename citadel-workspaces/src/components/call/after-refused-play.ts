import { toast } from 'sonner';
import { isCallStageMounted, soundAwaitsTap } from './call-stage-presence';
import { debugLog } from '@/lib/debug-config';

export const TAP_TO_HEAR: string = 'Tap anywhere to hear the call';
const TOAST_ID: string = 'call-sound-blocked';
/** What a browser counts as the person's touch. */
const GESTURES: readonly ['pointerup', 'keydown'] = ['pointerup', 'keydown'] as const;

/**
 * `element.play()` failed with `refusal`. When the browser is waiting for the person to touch the
 * page, say so and play on that touch; the returned function gives up and takes the message away.
 */
export function afterRefusedPlay(element: HTMLMediaElement, refusal: unknown): (() => void) | null {
  debugLog('Call', 'call sound did not start', refusal);
  // Any other refusal (the stream was replaced) is not cured by a touch.
  if (!(refusal instanceof DOMException) || refusal.name !== 'NotAllowedError') return null;

  const stop = (): void => {
    for (const gesture of GESTURES) document.removeEventListener(gesture, retry, true);
    soundAwaitsTap.set(false);
    toast.dismiss(TOAST_ID);
  };
  function retry(): void {
    element.play().then(stop, (error: unknown): void => debugLog('Call', 'call sound is still refused', error));
  }
  for (const gesture of GESTURES) document.addEventListener(gesture, retry, true);
  soundAwaitsTap.set(true);
  // With the call's own surface on screen the line is in it (CallStage): a toast there lay on the page's buttons.
  if (!isCallStageMounted()) toast(TAP_TO_HEAR, { id: TOAST_ID, duration: Infinity });
  return stop;
}

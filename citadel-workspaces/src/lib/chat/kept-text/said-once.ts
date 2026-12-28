/** Said once in this browser: it cannot keep what is typed and not sent. */
import { debugLog } from '@/lib/debug-config';

export const NOTHING_KEPT: string = 'This browser can\'t keep unsent messages. Send or copy them before you close it.';
export const SAID_KEY: string = 'citadel:said-text-not-kept';

let saidHere: boolean = false;

export function sayOnceThatNothingIsKept(say: (text: string) => void): void {
  if (saidHere) return;
  saidHere = true;
  try {
    if (localStorage.getItem(SAID_KEY) !== null) return;
    localStorage.setItem(SAID_KEY, '1');
  } catch (error: unknown) {
    // A browser that refuses this too says it once in each window.
    debugLog('KeptText', 'Could not note that it was said', error);
  }
  say(NOTHING_KEPT);
}

export function clearSaidForTests(): void { saidHere = false; }

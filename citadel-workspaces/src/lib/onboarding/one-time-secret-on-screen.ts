/**
 * Whether a one-time secret (the claim code) is on screen and not yet stored.
 *
 * While it is, leaving the page loses it for good: the control plane returns the code once, and
 * reopening /create starts a new workspace. So the screen that shows it holds this, which asks
 * before the tab unloads (`beforeunload`), and the page frame reads it to offer no link away.
 *
 * Browser Back is a popstate, which neither can stop; `lib/unsaved-edits.ts` records the same gap
 * and why (the app mounts `<BrowserRouter>`, not a data router).
 */

import { notifyEach } from '@/lib/notify-listeners';

const listeners: Set<() => void> = new Set<() => void>();
let holders: number = 0;

function askBeforeUnload(event: BeforeUnloadEvent): void {
  event.preventDefault();
  // Older engines prompt only when returnValue is set.
  event.returnValue = '';
}

/** Mark a secret on screen. Returns the function that marks it gone (stored, or the screen left). */
export function holdOneTimeSecret(): () => void {
  holders += 1;
  if (holders === 1) window.addEventListener('beforeunload', askBeforeUnload);
  notifyEach(listeners, 'one-time secret');
  let released: boolean = false;
  return (): void => {
    if (released) return;
    released = true;
    holders -= 1;
    if (holders === 0) window.removeEventListener('beforeunload', askBeforeUnload);
    notifyEach(listeners, 'one-time secret');
  };
}

export function oneTimeSecretOnScreen(): boolean {
  return holders > 0;
}

/** For useSyncExternalStore. */
export function subscribeOneTimeSecret(listener: () => void): () => void {
  listeners.add(listener);
  return (): void => { listeners.delete(listener); };
}

/**
 * Whether this window is the one that shows something only one window of the browser should: a
 * Web Lock held while it is wanted and the window is on screen. A window that goes to the back
 * lets it go, so the question is always in front of the person, and in one place.
 */
import { useEffect, useState } from 'react';

export function useOneWindow(name: string, wanted: boolean): boolean {
  const [held, setHeld] = useState<boolean>(false);
  const [onScreen, setOnScreen] = useState<boolean>((): boolean => document.visibilityState === 'visible');
  useEffect((): (() => void) => {
    const read = (): void => setOnScreen(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', read);
    return (): void => document.removeEventListener('visibilitychange', read);
  }, []);
  useEffect((): (() => void) | undefined => {
    if (!wanted || !onScreen) return undefined;
    const locks: LockManager | undefined = navigator.locks;
    if (!locks) {
      // No way to tell the windows apart (an old browser): shown in each, rather than in none.
      setHeld(true);
      return (): void => setHeld(false);
    }
    const waiting: AbortController = new AbortController();
    let release: () => void = (): void => undefined;
    const done: Promise<void> = new Promise<void>((resolve) => { release = resolve; });
    locks.request(name, { signal: waiting.signal }, (): Promise<void> => {
      if (waiting.signal.aborted) return Promise.resolve();
      setHeld(true);
      return done;
    }).catch((error: unknown): void => {
      if (!waiting.signal.aborted) console.error(`[one-window] ${name}: the lock could not be asked for`, error);
    });
    return (): void => {
      waiting.abort();
      release();
      setHeld(false);
    };
  }, [name, wanted, onScreen]);
  return held;
}

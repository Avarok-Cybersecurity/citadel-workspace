/**
 * One pane shown full screen: the pane fills the page, and the page is given the whole screen
 * where the browser can (lib/fullscreen/screen-port.ts). Where it cannot (an iPhone), or refuses,
 * the pane filling the page is the full screen there is.
 *
 * It starts only from `enter`, which is only ever a person's press on the button. It ends by the
 * same button, by Escape (the browser's own where it holds the screen, ours where it does not,
 * the pane's where it answers the key itself),
 * and when the pane goes away. Either way the keyboard returns to the button.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import type { ScreenPort } from '@/lib/fullscreen/screen-port';
import { debugLog } from '@/lib/debug-config';

export interface PaneFullscreen {
  readonly on: boolean;
  readonly enter: () => void;
  readonly leave: () => void;
  /** Whether a first Escape can say what a second does; false where the browser leaves at the first. */
  readonly asksTwice: () => boolean;
  /** The one button that says and changes the state, wherever it is drawn. */
  readonly button: RefObject<HTMLButtonElement>;
}

/** `answersEscape`: what the pane shows takes Escape itself (the desktop: a first press closes what is open or says what a second does). */
export function usePaneFullscreen(screen: ScreenPort, answersEscape: boolean): PaneFullscreen {
  const [on, setOn] = useState<boolean>(false);
  const button: RefObject<HTMLButtonElement> = useRef<HTMLButtonElement>(null);
  /** The page holds the screen because this pane asked. */
  const holds: MutableRefObject<boolean> = useRef<boolean>(false);

  /** What the person last asked for. */
  const wanted: MutableRefObject<boolean> = useRef<boolean>(false);
  /** The pane's own requests to the browser, one at a time, and how many are not settled yet. */
  const queue: MutableRefObject<Promise<void>> = useRef<Promise<void>>(Promise.resolve());
  const asking: MutableRefObject<number> = useRef<number>(0);

  /**
   * Brings the screen to what was last asked, after whatever was asked before has settled. A
   * browser gives the screen back some time after it is asked (an animation, on a Mac): a request
   * for the screen made meanwhile is refused or undone when that exit finishes, so a person who
   * left and pressed again at once ended out of full screen, or with a pane that filled only the
   * page. Nothing waits when nothing is in flight: the request is still made on the press.
   *
   * Old Safari is not covered: its prefixed exit returns no promise, so there is nothing to wait
   * for, the exit counts as settled at once, and a press made while the screen is still being
   * given back is asked of the browser straight away, as before. The pane can then end out of
   * full screen, or with its bar while only filling the page; one more press puts it right.
   */
  const settle: () => void = useCallback((): void => {
    const step = async (): Promise<void> => {
      try {
        if (wanted.current && !screen.isFilled() && screen.canFill()) { await screen.fill(); holds.current = true; }
        else if (!wanted.current && holds.current) { holds.current = false; await screen.unfill(); }
      } catch (error: unknown) {
        // Refused (a browser setting, an embedding page): the pane fills the page, which is what was asked for as far as it can be given.
        debugLog('Fullscreen', wanted.current ? 'the browser kept the screen; the pane fills the page' : 'the browser did not give the screen back when asked', error);
      } finally {
        asking.current -= 1;
      }
    };
    const idle: boolean = asking.current === 0;
    asking.current += 1;
    queue.current = idle ? step() : queue.current.then(step);
  }, [screen]);

  const leave: () => void = useCallback((): void => { setOn(false); wanted.current = false; settle(); }, [settle]);
  const enter: () => void = useCallback((): void => { setOn(true); wanted.current = true; settle(); }, [settle]);

  // The browser took the screen back (its own Escape, a key, another window): the pane goes back too.
  // Not while a request of the pane's own is in flight: that change is its own exit finishing.
  useEffect((): (() => void) => screen.onChange((): void => {
    if (screen.isFilled()) { holds.current = true; return; }
    if (asking.current > 0) return;
    if (holds.current) { holds.current = false; wanted.current = false; setOn(false); }
  }), [screen]);

  // Where the browser does not hold the screen, Escape is ours to answer.
  useEffect((): (() => void) | undefined => {
    if (!on) return undefined;
    if (answersEscape) { screen.holdEscape(); return (): void => screen.freeEscape(); }
    return screen.onEscape((): void => { if (!screen.isFilled()) leave(); });
  }, [on, screen, leave, answersEscape]);

  // The pane went away while full screen (its tab was left or closed): the screen goes back, also when the browser had not granted it yet.
  useEffect((): (() => void) => (): void => { wanted.current = false; settle(); }, [settle]);

  // The button is drawn in another place in each state: the keyboard follows it both ways.
  const was: MutableRefObject<boolean> = useRef<boolean>(on);
  useEffect((): void => {
    if (was.current === on) return;
    was.current = on;
    button.current?.focus({ preventScroll: true });
  }, [on]);

  return { on, enter, leave, asksTwice: screen.escapeIsOurs, button };
}

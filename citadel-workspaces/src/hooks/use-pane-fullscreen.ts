/**
 * One pane shown full screen: the pane fills the page, and the page is given the whole screen
 * where the browser can (lib/fullscreen/screen-port.ts). Where it cannot (an iPhone), or refuses,
 * the pane filling the page is the full screen there is.
 *
 * It starts only from `enter`, which is only ever a person's press on the button. It ends by the
 * same button, by Escape (the browser's own where it holds the screen, ours where it does not),
 * and when the pane goes away. Either way the keyboard returns to the button.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import type { ScreenPort } from '@/lib/fullscreen/screen-port';
import { debugLog } from '@/lib/debug-config';

export interface PaneFullscreen {
  readonly on: boolean;
  readonly enter: () => void;
  readonly leave: () => void;
  /** The one button that says and changes the state, wherever it is drawn. */
  readonly button: RefObject<HTMLButtonElement>;
}

export function usePaneFullscreen(screen: ScreenPort): PaneFullscreen {
  const [on, setOn] = useState<boolean>(false);
  const button: RefObject<HTMLButtonElement> = useRef<HTMLButtonElement>(null);
  /** The page holds the screen because this pane asked. */
  const holds: MutableRefObject<boolean> = useRef<boolean>(false);

  const leave: () => void = useCallback((): void => {
    setOn(false);
    if (!holds.current) return;
    holds.current = false;
    screen.unfill().catch((error: unknown): void => debugLog('Fullscreen', 'the browser did not give the screen back when asked', error));
  }, [screen]);

  const enter: () => void = useCallback((): void => {
    setOn(true);
    if (!screen.canFill()) return;
    screen.fill().then((): void => { holds.current = true; })
      // Refused (a browser setting, an embedding page): the pane fills the page, which is what was asked for as far as it can be given.
      .catch((error: unknown): void => debugLog('Fullscreen', 'the browser kept the screen; the pane fills the page', error));
  }, [screen]);

  // The browser took the screen back (its own Escape, a key, another window): the pane goes back too.
  useEffect((): (() => void) => screen.onChange((): void => {
    if (screen.isFilled()) { holds.current = true; return; }
    if (holds.current) { holds.current = false; setOn(false); }
  }), [screen]);

  // Where the browser does not hold the screen, Escape is ours to answer.
  useEffect((): (() => void) | undefined => {
    if (!on) return undefined;
    return screen.onEscape((): void => { if (!screen.isFilled()) leave(); });
  }, [on, screen, leave]);

  // The pane went away while full screen (its tab was left or closed): the screen goes back.
  useEffect((): (() => void) => (): void => {
    if (!holds.current) return;
    holds.current = false;
    screen.unfill().catch((error: unknown): void => debugLog('Fullscreen', 'the browser did not give the screen back when the pane closed', error));
  }, [screen]);

  // The button is drawn in another place in each state: the keyboard follows it both ways.
  const was: MutableRefObject<boolean> = useRef<boolean>(on);
  useEffect((): void => {
    if (was.current === on) return;
    was.current = on;
    button.current?.focus({ preventScroll: true });
  }, [on]);

  return { on, enter, leave, button };
}

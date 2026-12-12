/**
 * Whether the on-screen keyboard is up for something outside the shelf: a touch screen with the
 * focus in a text field. The page then has half its height, and the shelf gives its room to the
 * conversation until the typing is done.
 */
import { useEffect, useState, type RefObject } from 'react';

const TEXT_FIELD: string = 'textarea, [contenteditable="true"], input:not([type=button]):not([type=checkbox]):not([type=radio]):not([type=range]):not([type=submit])';

export function useTypingOnTouch(shelf: RefObject<HTMLElement>): boolean {
  const [typing, setTyping] = useState<boolean>(false);
  useEffect((): (() => void) => {
    const touch: MediaQueryList = window.matchMedia('(pointer: coarse)');
    const read = (): void => {
      const focused: Element | null = document.activeElement;
      setTyping(touch.matches && focused !== null && focused.matches(TEXT_FIELD) && shelf.current?.contains(focused) !== true);
    };
    // After the focus has settled: between a focusout and its focusin nothing is focused.
    let settling: number = 0;
    const soon = (): void => { window.clearTimeout(settling); settling = window.setTimeout(read, 0); };
    document.addEventListener('focusin', soon);
    document.addEventListener('focusout', soon);
    return (): void => {
      window.clearTimeout(settling);
      document.removeEventListener('focusin', soon);
      document.removeEventListener('focusout', soon);
    };
  }, [shelf]);
  return typing;
}

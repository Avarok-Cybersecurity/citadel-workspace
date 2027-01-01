/**
 * The keyboard and the pointer while a window's panel is open: the focus goes in and stays in, Esc
 * closes it and gives the focus back to what opened it, and a press anywhere else, or the page losing
 * the focus (an app's own frame taking it, too), closes it and leaves the focus where it went.
 */
import { useEffect, useRef, type RefObject } from 'react';

const REACHED: string = 'button:not(:disabled)';
/** What the bar and the desktop under the panel would take for theirs. */
const ITS_OWN: readonly string[] = ['pointerdown', 'dblclick', 'contextmenu'];

/** The panel's element, to be put on it. */
export function usePanelFocus(opener: RefObject<HTMLElement>, close: () => void): RefObject<HTMLDivElement> {
  const panel: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const closing: React.MutableRefObject<() => void> = useRef(close);
  closing.current = close;
  useEffect((): (() => void) => {
    const el: HTMLDivElement | null = panel.current;
    if (el === null) throw new Error('the panel is not on the page');
    el.focus({ preventScroll: true });
    const pressed = (event: PointerEvent): void => {
      const at: Node = event.target as Node;
      if (!el.contains(at) && opener.current?.contains(at) !== true) closing.current();
    };
    const left = (): void => closing.current();
    const keep = (event: Event): void => event.stopPropagation();
    const key = (event: KeyboardEvent): void => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); closing.current(); opener.current?.focus({ preventScroll: true }); return; }
      if (event.key !== 'Tab') return;
      const all: HTMLElement[] = [...el.querySelectorAll<HTMLElement>(REACHED)];
      const at: number = all.indexOf(document.activeElement as HTMLElement);
      const past: boolean = event.shiftKey ? at <= 0 : at === all.length - 1;
      if (!past) return;
      event.preventDefault();
      all[event.shiftKey ? all.length - 1 : 0]?.focus();
    };
    document.addEventListener('pointerdown', pressed, true);
    window.addEventListener('blur', left);
    el.addEventListener('keydown', key);
    for (const name of ITS_OWN) el.addEventListener(name, keep);
    // The element's own go with it.
    return (): void => { document.removeEventListener('pointerdown', pressed, true); window.removeEventListener('blur', left); };
  }, [opener]);
  return panel;
}

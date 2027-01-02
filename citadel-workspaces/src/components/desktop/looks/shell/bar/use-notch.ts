/**
 * The notch, live: its state (lib/desktop/bar/notch-state.ts), the two waits that end by
 * themselves, and the desktop's keys that belong to it: Escape one step at a time, F for full
 * screen, "/" to find. The single keys are the desktop's only while nobody writes and no window
 * has the keyboard.
 */
import { useEffect, useMemo, useReducer, useRef, type Dispatch, type MutableRefObject, type RefObject } from 'react';
import type { PaneFullscreen } from '@/hooks/use-pane-fullscreen';
import type { NotchView } from '@/lib/desktop/bar/bar-room';
import { ANNOUNCE_MS, escapeStep, HINT_MS, NOTCH_AT_REST, notchNext, notchView, type EscapeStep, type NotchEvent, type NotchState } from '@/lib/desktop/bar/notch-state';
import { useDeskPorts, type ClockPort } from '../../../desk-ports';

export interface NotchHand {
  readonly view: NotchView;
  readonly tell: Dispatch<NotchEvent>;
  /** What opens and closes it: the keyboard returns here when Escape closes it. */
  readonly place: RefObject<HTMLButtonElement>;
}
interface NotchAsked { readonly screen: PaneFullscreen | null; readonly grows: boolean; readonly onFind: () => void }

const NOT_A_KEY: ReadonlySet<string> = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Fn']);
const WRITING: string = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
/** The desktop itself has the keyboard: no field, no window, nothing open over it, nothing outside it. */
function atDesktop(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target === target.ownerDocument.body) return true;
  return target.closest('.desk') !== null && target.closest(`.desk-window, [role="menu"], [role="dialog"], ${WRITING}`) === null;
}

export function useNotch({ screen, grows, onFind }: NotchAsked): NotchHand {
  const clock: ClockPort = useDeskPorts().clock;
  const [state, tell]: [NotchState, Dispatch<NotchEvent>] = useReducer(notchNext, NOTCH_AT_REST);
  const place: RefObject<HTMLButtonElement> = useRef<HTMLButtonElement>(null);
  const filled: boolean = screen?.on === true;
  const was: MutableRefObject<boolean> = useRef<boolean>(filled);
  useEffect((): (() => void) | undefined => {
    if (was.current !== filled) tell(filled ? 'filled' : 'unfilled');
    was.current = filled;
    return filled ? clock.after(ANNOUNCE_MS, (): void => tell('announced')) : undefined;
  }, [filled, clock]);
  useEffect((): (() => void) | undefined => (state.hint ? clock.after(HINT_MS, (): void => tell('unhint')) : undefined), [state.hint, clock]);

  const now: MutableRefObject<{ readonly state: NotchState; readonly screen: PaneFullscreen | null; readonly onFind: () => void }> = useRef({ state, screen, onFind });
  now.current = { state, screen, onFind };
  useEffect((): (() => void) => {
    const onKey = (event: KeyboardEvent): void => {
      const { state: at, screen: full, onFind: find } = now.current;
      if (event.key !== 'Escape' && !NOT_A_KEY.has(event.key)) tell('unhint');
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
      if (event.key === 'Escape') {
        const step: EscapeStep = escapeStep(at, full?.on === true, full?.asksTwice() === true);
        if (step === 'nothing' || event.repeat) return;
        event.preventDefault();
        if (step === 'close') { tell('close'); place.current?.focus({ preventScroll: true }); } else if (step === 'hint') tell('hint'); else full?.leave();
      } else if (event.key === '/' && atDesktop(event.target)) { event.preventDefault(); tell('close'); find(); }
      else if (event.key.toLowerCase() === 'f' && !event.repeat && full !== null && atDesktop(event.target)) { event.preventDefault(); if (full.on) full.leave(); else full.enter(); }
    };
    document.addEventListener('keydown', onKey);
    return (): void => document.removeEventListener('keydown', onKey);
  }, []);
  const view: NotchView = notchView(state, grows);
  return useMemo((): NotchHand => ({ view, tell, place }), [view]);
}

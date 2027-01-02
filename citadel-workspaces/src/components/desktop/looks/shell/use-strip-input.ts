/**
 * The desktops' keys and the two-finger swipe. Keys are heard on the document, since a pressed
 * button has no focus in Safari; each is a chord nothing else here uses, and none is taken from a
 * dialog, a menu or a field being written in. A swipe follows the fingers by one custom property and no render.
 */
import { useEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import { swipePull, swipeTo } from '@/lib/desktop/edge-hold';
import { shownRect } from '@/lib/desktop/window-geometry';
import { frontWindow } from '@/lib/desktop/window-reducer';
import type { Area, DeskAction, DeskState, DeskWindow } from '@/lib/desktop/window-types';
import { useDeskPorts } from '../../desk-ports';
import { besideIn, type OrgSwitch, type StripPlace, type StripShell } from '../../strip-shell';

const elsewhere = (target: EventTarget | null): boolean => target instanceof Element && target.closest('[role="dialog"]:not(.desk-window), [role="alertdialog"], [role="menu"]') !== null;
const writing = (target: EventTarget | null): boolean => target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select') !== null);

interface StripInput { readonly strip: StripShell; readonly org: OrgSwitch; readonly onPark: () => void; readonly state: DeskState; readonly dispatch: (action: DeskAction) => void; readonly area: Area | null; readonly undo: (() => void) | null }

/** Does what a key asks; false when it asks for nothing here. */
function asked(event: KeyboardEvent, { strip, org, onPark, state, dispatch, area, undo }: StripInput): boolean {
  if (event.ctrlKey && !event.altKey && !event.metaKey && event.code === 'KeyZ' && undo !== null && !writing(event.target)) { undo(); return true; }
  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && /^Digit[1-9]$/.test(event.code) && !writing(event.target)) {
    const to: StripPlace | undefined = strip.desks[Number(event.code.slice(5)) - 1];
    if (to !== undefined) { org.set(false); strip.act({ kind: 'go', to: to.id }); }
    return to !== undefined;
  }
  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && (event.code === 'KeyM' || event.code === 'ArrowUp') && !writing(event.target)) {
    const front: DeskWindow | null = org.open ? null : frontWindow(state.windows);
    if (front !== null) dispatch({ kind: event.code === 'KeyM' ? 'minimise' : 'toggle-maximise', id: front.id });
    return front !== null;
  }
  if (!event.ctrlKey || !event.altKey || event.metaKey) return false;
  if (event.code === 'ArrowUp') { if (event.shiftKey) onPark(); else org.set(true); return true; }
  if (event.code === 'ArrowDown') { org.set(false); return true; }
  if (event.code === 'KeyN') { org.set(false); strip.act({ kind: 'new', side: event.shiftKey ? 'left' : 'right', temporary: true }); return true; }
  const side: 'left' | 'right' | null = event.code === 'ArrowLeft' ? 'left' : event.code === 'ArrowRight' ? 'right' : null;
  if (side === null || org.open) return false;
  const front: DeskWindow | undefined = state.windows.find((w: DeskWindow): boolean => w.id === strip.front?.id);
  if (!event.shiftKey) strip.act({ kind: 'step', side, make: false });
  else if (strip.front !== null && front !== undefined && area !== null) strip.act({ kind: 'take', window: strip.front, side, rect: front.mode === 'normal' ? front.rect : shownRect({ ...front, mode: 'normal' }, area), mode: front.mode });
  return true;
}

const SETTLE_MS: number = 140;
export function useStripInput(stage: RefObject<HTMLElement>, input: StripInput): void {
  const clock: ReturnType<typeof useDeskPorts>['clock'] = useDeskPorts().clock;
  const now: MutableRefObject<StripInput> = useRef<StripInput>(input);
  now.current = input;
  useEffect((): (() => void) => {
    const onKey = (event: KeyboardEvent): void => { if (!event.defaultPrevented && !elsewhere(event.target) && asked(event, now.current)) event.preventDefault(); };
    document.addEventListener('keydown', onKey);
    return (): void => document.removeEventListener('keydown', onKey);
  }, []);
  useEffect((): (() => void) | undefined => {
    const el: HTMLElement | null = stage.current;
    if (el === null) return undefined;
    let pull: number = 0;
    let rest: () => void = (): void => undefined;
    const settle = (): void => {
      const to: 'left' | 'right' | null = swipeTo(pull, el.clientWidth);
      pull = 0;
      delete el.dataset.pulling;
      el.style.removeProperty('--desk-pull');
      if (to !== null) now.current.strip.act({ kind: 'step', side: to, make: false });
    };
    const onWheel = (event: WheelEvent): void => {
      const inWindow: boolean = event.target instanceof Element && event.target.closest('.desk-window, .org') !== null;
      if (event.ctrlKey || now.current.org.open || (pull === 0 && (inWindow || Math.abs(event.deltaX) <= Math.abs(event.deltaY)))) return;
      event.preventDefault();
      const { strip } = now.current;
      if (pull === 0) strip.near();
      pull -= event.deltaX;
      el.dataset.pulling = 'true';
      el.style.setProperty('--desk-pull', `${swipePull(pull, besideIn(strip, 'left') !== null, besideIn(strip, 'right') !== null)}px`);
      rest();
      rest = clock.after(SETTLE_MS, settle);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return (): void => { rest(); el.removeEventListener('wheel', onWheel); };
  }, [stage, clock]);
}

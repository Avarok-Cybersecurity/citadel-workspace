/**
 * A finger held still asks for the menu of what it is on, as a right click does: the page is told so
 * with the same event, so each menu has one way in. The menus' own wait is 700 ms, which reads as
 * broken; this one ends first.
 */
import { useEffect, useMemo, useRef, type MutableRefObject, type PointerEvent } from 'react';
import { useDeskPorts, type ClockPort } from './desk-ports';

/** Holding a finger this long is asking for the menu, not opening. */
export const HELD_MS: number = 500;
/** Up to this many px a finger is still. */
export const FINGER_SLOP: number = 8;

export interface HeldMenu {
  readonly onPointerDownCapture: (event: PointerEvent) => void;
  readonly onPointerMoveCapture: (event: PointerEvent) => void;
  readonly onPointerUpCapture: () => void;
  readonly onPointerCancelCapture: () => void;
  /** The browser asked for it itself. */
  readonly onContextMenuCapture: () => void;
}

/** For the menu's trigger. */
export function useHeldMenu(): HeldMenu {
  const clock: ClockPort = useDeskPorts().clock;
  const press: MutableRefObject<{ readonly x: number; readonly y: number; readonly cancel: () => void } | null> = useRef<{ readonly x: number; readonly y: number; readonly cancel: () => void } | null>(null);
  const on: HeldMenu = useMemo((): HeldMenu => {
    const over = (): void => { press.current?.cancel(); press.current = null; };
    return {
      onPointerDownCapture: (event: PointerEvent): void => {
        over();
        if (event.pointerType === 'mouse' || !event.isPrimary) return;
        const { target, clientX, clientY }: PointerEvent = event;
        press.current = { x: clientX, y: clientY, cancel: clock.after(HELD_MS, (): void => {
          press.current = null;
          target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX, clientY }));
        }) };
      },
      onPointerMoveCapture: (event: PointerEvent): void => { if (press.current !== null && Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > FINGER_SLOP) over(); },
      onPointerUpCapture: over, onPointerCancelCapture: over, onContextMenuCapture: over,
    };
  }, [clock]);
  useEffect((): (() => void) => on.onPointerUpCapture, [on]);
  return on;
}

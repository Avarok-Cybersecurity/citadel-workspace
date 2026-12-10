/**
 * A long press opens a bubble's menu on touch: LONG_PRESS_MS held still, a short buzz where the
 * device has one, and the menu.
 *
 * Radix's own touch long press waits 700 ms, which reads as broken; a press here is the only
 * one, so its handler is skipped (default prevented). The browser's own long-press response is
 * the bubble's job to switch off in CSS (no callout, no selection on a coarse pointer), and the
 * `contextmenu` Android raises for the same press, after ours, is swallowed here. Lifting the
 * finger that opened the menu neither selects the item now under it nor clicks what it was on
 * (release-guard).
 */
import { useCallback, useEffect, useRef, type MutableRefObject, type PointerEvent, type MouseEvent } from 'react';
import { isOurs } from './open-menu';
import { guardRelease, type EndGuard } from './release-guard';

export const LONG_PRESS_MS: number = 450;
/** Further than this and the finger is scrolling, not pressing. */
export const LONG_PRESS_SLOP_PX: number = 10;
/** How long after a long press the browser's own contextmenu for it is still expected. */
const ECHO_MS: number = 1500;
const HAPTIC_MS: number = 10;

export interface LongPressHandlers {
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onContextMenu: (event: MouseEvent<HTMLElement>) => void;
}

interface Press {
  /** Only this pointer's moves are the finger drifting: WebKit sends a mouse pointermove after a tap. */
  readonly pointerId: number;
  readonly x: number;
  readonly y: number;
  readonly timer: ReturnType<typeof setTimeout>;
}

export function useLongPress(onLongPress: (target: HTMLElement) => void, now: () => number): LongPressHandlers {
  const press: MutableRefObject<Press | null> = useRef<Press | null>(null);
  const firedAt: MutableRefObject<number | null> = useRef<number | null>(null);
  const endGuard: MutableRefObject<EndGuard | null> = useRef<EndGuard | null>(null);
  useEffect(() => (): void => { endGuard.current?.(); }, []);
  const cancel: () => void = useCallback((): void => {
    if (press.current !== null) clearTimeout(press.current.timer);
    press.current = null;
  }, []);

  return {
    onPointerDown: (event: PointerEvent<HTMLElement>): void => {
      // A new press: the last long press's echoes have come or will not, and this press's own
      // tap must not be taken for one.
      firedAt.current = null;
      if (event.pointerType === 'mouse' || !event.isPrimary) return;
      event.preventDefault();
      cancel();
      const target: HTMLElement = event.currentTarget;
      const pointerId: number = event.pointerId;
      press.current = {
        pointerId,
        x: event.clientX,
        y: event.clientY,
        timer: setTimeout((): void => {
          press.current = null;
          firedAt.current = now();
          endGuard.current?.();
          endGuard.current = guardRelease(target.ownerDocument, pointerId);
          if (typeof navigator.vibrate === 'function') navigator.vibrate(HAPTIC_MS);
          onLongPress(target);
        }, LONG_PRESS_MS),
      };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>): void => {
      const held: Press | null = press.current;
      if (held !== null && event.pointerId === held.pointerId && Math.hypot(event.clientX - held.x, event.clientY - held.y) > LONG_PRESS_SLOP_PX) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onContextMenu: (event: MouseEvent<HTMLElement>): void => {
      if (isOurs(event.nativeEvent)) return;
      if (firedAt.current !== null && now() - firedAt.current < ECHO_MS) event.preventDefault();
    },
  };
}

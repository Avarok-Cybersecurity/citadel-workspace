/**
 * What opens the document's context menu, inside the page view only: a right click (the
 * browser's own menu is replaced there and nowhere else), a long press on a touch screen, and
 * Shift+F10 or the menu key in the document. A pointer opens it at the pointer, the keyboard at
 * the caret. Engines differ in whether a menu key or a long press also fires `contextmenu`, so a
 * `contextmenu` a moment after one of those is the same request; nothing else is held back.
 */
import { useEffect, type RefObject } from 'react';
import type { MenuPoint } from './DocsContextMenu';

/** How long a finger rests before it is a long press, ms. */
export const LONG_PRESS_MS: number = 500;
/** How far a finger may drift and still be pressing, CSS px. */
const LONG_PRESS_SLOP_PX: number = 10;
/** Within this long after a key or a long press opened it, a `contextmenu` is the same request, ms. */
const SAME_REQUEST_MS: number = 600;

export interface MenuTriggers {
  /** A pointer asked at a client point over `target`. */
  readonly atPointer: (point: MenuPoint, target: EventTarget | null) => void;
  /** The keyboard asked: at the caret. */
  readonly atCaret: () => void;
  /** Escape before the menu is there: whatever was asked for is no longer wanted. */
  readonly withdraw: () => void;
  readonly now: () => number;
  readonly delay: (ms: number, task: () => void) => () => void;
}

export function isMenuKey(e: KeyboardEvent): boolean {
  return e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey);
}

export function useMenuTriggers(surface: RefObject<HTMLElement>, keyboard: RefObject<HTMLElement>, triggers: MenuTriggers): void {
  useEffect((): (() => void) | undefined => {
    const area: HTMLElement | null = surface.current;
    const keys: HTMLElement | null = keyboard.current;
    if (area === null || keys === null) return undefined;
    let echoUntil: number = Number.NEGATIVE_INFINITY;
    const expectEcho = (): void => { echoUntil = triggers.now() + SAME_REQUEST_MS; };
    let cancelPress: (() => void) | null = null;
    let pressAt: MenuPoint | null = null;
    const stopPress = (): void => { cancelPress?.(); cancelPress = null; pressAt = null; };
    const onContextMenu = (e: MouseEvent): void => {
      e.preventDefault();
      if (triggers.now() < echoUntil) return;
      if (e.target === keys) triggers.atCaret();
      else triggers.atPointer({ x: e.clientX, y: e.clientY }, e.target);
    };
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') triggers.withdraw();
      if (!isMenuKey(e)) return;
      e.preventDefault();
      e.stopPropagation();
      expectEcho();
      triggers.atCaret();
    };
    const onDown = (e: PointerEvent): void => {
      if (e.pointerType !== 'touch') return;
      stopPress();
      const at: MenuPoint = { x: e.clientX, y: e.clientY };
      const target: EventTarget | null = e.target;
      pressAt = at;
      cancelPress = triggers.delay(LONG_PRESS_MS, (): void => {
        cancelPress = null;
        expectEcho();
        triggers.atPointer(at, target);
      });
    };
    const onMove = (e: PointerEvent): void => {
      if (pressAt !== null && Math.hypot(e.clientX - pressAt.x, e.clientY - pressAt.y) > LONG_PRESS_SLOP_PX) stopPress();
    };
    area.addEventListener('contextmenu', onContextMenu);
    area.addEventListener('pointerdown', onDown);
    area.addEventListener('pointermove', onMove);
    area.addEventListener('pointerup', stopPress);
    area.addEventListener('pointercancel', stopPress);
    keys.addEventListener('keydown', onKeyDown, true);
    return (): void => {
      stopPress();
      area.removeEventListener('contextmenu', onContextMenu);
      area.removeEventListener('pointerdown', onDown);
      area.removeEventListener('pointermove', onMove);
      area.removeEventListener('pointerup', stopPress);
      area.removeEventListener('pointercancel', stopPress);
      keys.removeEventListener('keydown', onKeyDown, true);
    };
  }, [surface, keyboard, triggers]);
}

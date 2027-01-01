/**
 * A window held by a pointer: its title bar to move it, an edge or corner to resize it. What
 * holding is, use-pointer-hold.ts says; this is what it means for a window.
 *
 * A move slides the window's own layer with a transform, and nothing is laid out. A resize gives the
 * window's element its new box in every frame, so its content is laid out at the size under the
 * pointer; the element is a layout island (structure.css), so nothing outside it is. In both, React
 * renders nothing until it is let go, and the window manager is told once, by one action. Where
 * the window may be is the window manager's own rule (window-geometry.ts), so the box on screen is
 * the one it keeps.
 */
import { useCallback, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { clampRect, heldRect, minSizeOf, resizedBy, shownRect, snapAt, type Edge, type Size } from '@/lib/desktop/window-geometry';
import type { Area, DeskAction, DeskWindow, Rect, WindowMode } from '@/lib/desktop/window-types';
import { usePointerHold, type HoldRules, type Point, type PointerHold } from './use-pointer-hold';

type Snap = Exclude<WindowMode, 'normal'> | null;

interface WindowPointerInput {
  win: DeskWindow;
  area: Area;
  /** The element windows are positioned in: pointer positions are read against it. */
  layer: RefObject<HTMLElement>;
  /** The window's own element. */
  frame: RefObject<HTMLElement>;
  dispatch: (action: DeskAction) => void;
  /** Where letting go now would snap it, for the shell to show. */
  onSnapHint: (mode: Snap) => void;
}

/** Up to this many px a press on the title bar is a click or half a double click, not a move. */
const SLOP: number = 4;

export interface WindowPointer {
  readonly move: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly resize: (edge: Edge) => (event: ReactPointerEvent<HTMLElement>) => void;
  readonly letGo: PointerHold<Rect>['letGo'];
  readonly on: PointerHold<Rect>['on'];
}

/** A window's box, as DeskFrame draws it and as a resize writes it: one place says how. */
export const boxStyle = (rect: Rect): Record<'left' | 'top' | 'width' | 'height', string> => ({ left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` });

/** How many px of the page one of the desktop's own is: a desktop may be drawn smaller or larger than it is. */
const scaleOf = (layer: HTMLElement): number => (layer.offsetWidth === 0 ? 1 : layer.getBoundingClientRect().width / layer.offsetWidth);

const modeAction = (id: number, mode: Exclude<WindowMode, 'normal'>): DeskAction => (mode === 'maximised' ? { kind: 'toggle-maximise', id } : { kind: 'snap', id, side: mode });

export function useWindowPointer({ win, area, layer, frame, dispatch, onSnapHint }: WindowPointerInput): WindowPointer {
  const { take, letGo, on }: PointerHold<Rect> = usePointerHold<Rect>();
  const min: Size = minSizeOf(win.app);

  const moving: (el: HTMLElement, from: Point, scale: number) => HoldRules<Rect> = useCallback((el: HTMLElement, from: Point, scale: number): HoldRules<Rect> => {
    const start: Rect = heldRect(win, from.x, area);
    let snap: Snap = null;
    const hint = (next: Snap): void => { if (next !== snap) { snap = next; onSnapHint(next); } };
    const settle = (): void => { el.style.transform = ''; el.style.willChange = ''; delete el.dataset.held; };
    return {
      start, slop: SLOP,
      lift: (): void => {
        // A window taken hold of while it fills the room or a half gets its own size back, once, under the pointer.
        if (win.mode !== 'normal') dispatch({ kind: 'move', id: win.id, x: start.x, y: start.y });
        el.style.willChange = 'transform';
        el.dataset.held = 'move';
      },
      at: (by: Point): Rect => {
        const [dx, dy]: readonly [number, number] = [by.x / scale, by.y / scale];
        hint(snapAt(from.x + dx, from.y + dy, area));
        return clampRect({ ...start, x: start.x + dx, y: start.y + dy }, area, min);
      },
      write: (now: Rect): void => { el.style.transform = `translate3d(${now.x - start.x}px, ${now.y - start.y}px, 0)`; },
      drop: (last: Rect): void => {
        const to: Snap = snap;
        settle();
        hint(null);
        dispatch(to === null ? { kind: 'move', id: win.id, x: last.x, y: last.y } : modeAction(win.id, to));
      },
      back: (): void => {
        settle();
        hint(null);
        if (win.mode === 'normal') return;
        dispatch({ kind: 'resize', id: win.id, rect: win.rect });
        dispatch(modeAction(win.id, win.mode));
      },
    };
  }, [win, area, min, dispatch, onSnapHint]);

  const resizing: (el: HTMLElement, edge: Edge, scale: number) => HoldRules<Rect> = useCallback((el: HTMLElement, edge: Edge, scale: number): HoldRules<Rect> => {
    const start: Rect = shownRect(win, area);
    const write = (now: Rect): void => { Object.assign(el.style, boxStyle(now)); };
    return {
      start, slop: 0,
      lift: (): void => { el.dataset.held = 'size'; },
      at: (by: Point): Rect => resizedBy(start, edge, by.x / scale, by.y / scale, area, min),
      write,
      drop: (last: Rect): void => { delete el.dataset.held; dispatch({ kind: 'resize', id: win.id, rect: last }); },
      back: (): void => { delete el.dataset.held; write(start); },
    };
  }, [win, area, min, dispatch]);

  const move: WindowPointer['move'] = useCallback((event: ReactPointerEvent<HTMLElement>): void => {
    if (frame.current === null || layer.current === null || (event.target as HTMLElement).closest('button, [role="menuitem"]') !== null) return;
    const room: DOMRect = layer.current.getBoundingClientRect();
    const scale: number = scaleOf(layer.current);
    take(event, moving(frame.current, { x: (event.clientX - room.left) / scale, y: (event.clientY - room.top) / scale }, scale));
  }, [take, moving, frame, layer]);
  const resize: WindowPointer['resize'] = useCallback((edge: Edge) => (event: ReactPointerEvent<HTMLElement>): void => {
    if (frame.current !== null && layer.current !== null) take(event, resizing(frame.current, edge, scaleOf(layer.current)));
  }, [take, resizing, frame, layer]);

  return { move, resize, letGo, on };
}

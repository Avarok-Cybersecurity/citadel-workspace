/**
 * A window held by a pointer: its title bar to move it, an edge or corner to resize it.
 *
 * While it is held nothing is laid out and React renders nothing. A move slides the window's own
 * layer with a transform; a resize stretches an outline over it, and the window takes the new
 * size once, when it is let go. Each is written at most once a frame, and the layer hint is set
 * only for as long as the hold lasts. Letting go hands the window manager one action with where
 * the rules (window-geometry.ts) put it. So a drag costs the compositor a moved layer, which is
 * also the cheapest thing a browser without a graphics card can be asked for.
 */
import { useCallback, useEffect, useRef, type MutableRefObject, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { clampRect, heldRect, minSizeOf, resizedBy, shownRect, snapAt, type Edge, type Size } from '@/lib/desktop/window-geometry';
import type { Area, DeskAction, DeskWindow, Rect, WindowMode } from '@/lib/desktop/window-types';
import { useDeskPorts, type FramePort } from '../../desk-ports';

export type Hold = Edge | 'move';
type Snap = Exclude<WindowMode, 'normal'> | null;
interface Point { readonly x: number; readonly y: number }

interface Held {
  readonly hold: Hold;
  readonly pointer: number;
  readonly from: Point;
  /** The rect the window is laid out at for the length of the hold. */
  readonly start: Rect;
  moved: boolean;
  snap: Snap;
  /** Where it would be if let go now. */
  next: Rect;
  /** The frame the next write waits for; 0 when none is asked for. */
  frame: number;
}

interface WindowPointerInput {
  win: DeskWindow;
  area: Area;
  /** The element windows are positioned in: pointer positions are read against it. */
  layer: RefObject<HTMLElement>;
  /** The window's own element: what a move slides. */
  frame: RefObject<HTMLElement>;
  /** The outline a resize stretches, covering the window when it is not stretched. */
  outline: RefObject<HTMLElement>;
  dispatch: (action: DeskAction) => void;
  /** Where the window would snap if let go now; null when it would stay. */
  onSnapHint: (mode: Snap) => void;
}

/** Past this many px a press on the title bar is a move, not a click or a double click. */
const SLOP: number = 4;

export interface WindowPointer {
  readonly begin: (hold: Hold) => (event: ReactPointerEvent<HTMLElement>) => void;
  readonly move: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly end: (event: ReactPointerEvent<HTMLElement>) => void;
}

/** What a hold has written to the page so far, undone. */
function settle(frame: HTMLElement | null, outline: HTMLElement | null): void {
  if (frame !== null) { frame.style.transform = ''; frame.style.willChange = ''; delete frame.dataset.held; }
  if (outline !== null) { outline.style.transform = ''; outline.style.willChange = ''; outline.hidden = true; }
}

export function useWindowPointer({ win, area, layer, frame, outline, dispatch, onSnapHint }: WindowPointerInput): WindowPointer {
  const held: MutableRefObject<Held | null> = useRef<Held | null>(null);
  const frames: FramePort = useDeskPorts().frames;
  const min: Size = minSizeOf(win.app);
  const at: (event: ReactPointerEvent<HTMLElement>) => Point = useCallback((event: ReactPointerEvent<HTMLElement>): Point => {
    const box: DOMRect | undefined = layer.current?.getBoundingClientRect();
    return { x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) };
  }, [layer]);

  const write: () => void = useCallback((): void => {
    const h: Held | null = held.current;
    if (h === null) return;
    h.frame = 0;
    const [dx, dy]: [number, number] = [h.next.x - h.start.x, h.next.y - h.start.y];
    if (h.hold === 'move') { if (frame.current !== null) frame.current.style.transform = `translate3d(${dx}px, ${dy}px, 0)`; return; }
    if (outline.current !== null) outline.current.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${h.next.w / h.start.w}, ${h.next.h / h.start.h})`;
  }, [frame, outline]);

  const begin: WindowPointer['begin'] = useCallback((hold: Hold) => (event: ReactPointerEvent<HTMLElement>): void => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button, [role="menuitem"]') !== null) return;
    const from: Point = at(event);
    event.currentTarget.setPointerCapture(event.pointerId);
    const start: Rect = hold === 'move' ? heldRect(win, from.x, area) : shownRect(win, area);
    held.current = { hold, pointer: event.pointerId, from, start, moved: false, snap: null, next: start, frame: 0 };
  }, [at, win, area]);

  const move: WindowPointer['move'] = useCallback((event: ReactPointerEvent<HTMLElement>): void => {
    const h: Held | null = held.current;
    if (h === null || h.pointer !== event.pointerId) return;
    const now: Point = at(event);
    const [dx, dy]: [number, number] = [now.x - h.from.x, now.y - h.from.y];
    if (!h.moved) {
      if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
      h.moved = true;
      // A window taken hold of while it fills the room or a half gets its own size back, once, under the pointer.
      if (h.hold === 'move' && win.mode !== 'normal') dispatch({ kind: 'move', id: win.id, x: h.start.x, y: h.start.y });
      const lifted: HTMLElement | null = h.hold === 'move' ? frame.current : outline.current;
      if (lifted !== null) { lifted.style.willChange = 'transform'; lifted.hidden = false; }
      if (frame.current !== null) frame.current.dataset.held = h.hold === 'move' ? 'move' : 'size';
    }
    h.next = h.hold === 'move' ? clampRect({ ...h.start, x: h.start.x + dx, y: h.start.y + dy }, area, min) : clampRect(resizedBy(h.start, h.hold, dx, dy, area, min), area, min);
    if (h.frame === 0) h.frame = frames.request(write);
    if (h.hold !== 'move') return;
    const snap: Snap = snapAt(now.x, now.y, area);
    if (snap !== h.snap) { h.snap = snap; onSnapHint(snap); }
  }, [at, area, min, dispatch, onSnapHint, win.id, win.mode, frame, outline, write, frames]);

  const end: WindowPointer['end'] = useCallback((event: ReactPointerEvent<HTMLElement>): void => {
    const h: Held | null = held.current;
    if (h === null || h.pointer !== event.pointerId) return;
    held.current = null;
    if (h.frame !== 0) frames.cancel(h.frame);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    settle(frame.current, outline.current);
    if (!h.moved) return;
    if (h.snap !== null) {
      onSnapHint(null);
      dispatch(h.snap === 'maximised' ? { kind: 'toggle-maximise', id: win.id } : { kind: 'snap', id: win.id, side: h.snap });
    } else if (h.hold === 'move') dispatch({ kind: 'move', id: win.id, x: h.next.x, y: h.next.y });
    else dispatch({ kind: 'resize', id: win.id, rect: h.next });
  }, [dispatch, onSnapHint, win.id, frame, outline, frames]);

  // A window that goes away while held leaves no frame asked for.
  useEffect((): (() => void) => (): void => { if (held.current !== null && held.current.frame !== 0) frames.cancel(held.current.frame); }, [frames]);

  return { begin, move, end };
}

/**
 * One thing held by a pointer, from the press until it is let go or given back. It knows nothing
 * of what is held: the rules it is handed say what moving means and what to write to the page.
 *
 * - The page is written at most once a frame, however often the pointer reports, and once more as
 *   it is let go, so what is on screen then is what is handed on.
 * - The pointer is captured, so nothing it passes over can take it.
 * - Escape, or the browser taking the pointer away, gives the thing back as it was.
 * - The press selects no text until it ends, given back or not: the next press would drag what was
 *   selected, and leave the thing where it is.
 */
import { useCallback, useEffect, useMemo, useRef, type MutableRefObject, type PointerEvent as ReactPointerEvent } from 'react';
import { useDeskPorts, type FramePort } from '../../desk-ports';

export interface Point { readonly x: number; readonly y: number }

/** What holding one thing means. `T` is the thing as it stands under the pointer. */
export interface HoldRules<T> {
  /** As it stands at the press, before it moves. */
  readonly start: T;
  /** How far the pointer goes, in px, before the press is a hold and not a click; 0 where a click means nothing. */
  readonly slop: number;
  /** It has started to move: called once, before the first `at`. */
  readonly lift: () => void;
  /** Where it is with the pointer `by` from the press. */
  readonly at: (by: Point) => T;
  /** Puts it there on the page. */
  readonly write: (now: T) => void;
  /** It was let go there. */
  readonly drop: (last: T) => void;
  /** It was given back: whatever `lift` and `write` did is undone. */
  readonly back: () => void;
}

/** From here to the end of this press nothing is selected; a press whose end was missed ends with the next one. */
function selectNothingInThisPress(): void {
  const refuse = (event: Event): void => event.preventDefault();
  const ends: readonly string[] = ['pointerup', 'pointercancel', 'pointerdown'];
  const over = (): void => {
    document.removeEventListener('selectstart', refuse, true);
    ends.forEach((end: string): void => window.removeEventListener(end, over, true));
  };
  document.addEventListener('selectstart', refuse, true);
  ends.forEach((end: string): void => window.addEventListener(end, over, true));
}

interface Held<T> {
  readonly rules: HoldRules<T>;
  readonly pointer: number;
  readonly from: Point;
  readonly by: HTMLElement;
  moved: boolean;
  now: T;
  /** The frame the next write waits for; 0 when none is asked for. */
  frame: number;
  unlisten: () => void;
}

export interface PointerHold<T> {
  /** Takes hold for a press; nothing happens while something is held already. */
  readonly take: (event: ReactPointerEvent<HTMLElement>, rules: HoldRules<T>) => void;
  /** Gives back what is held, as Escape does: the press turned out to be for something else (a menu). */
  readonly letGo: () => void;
  /** For the element pressed: the rest of the hold is heard there. */
  readonly on: {
    readonly onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
    readonly onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
    readonly onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
  };
}

export function usePointerHold<T>(): PointerHold<T> {
  const held: MutableRefObject<Held<T> | null> = useRef<Held<T> | null>(null);
  const frames: FramePort = useDeskPorts().frames;

  /** The hold is over: no frame, key or pointer of it is left. Returns what was held. */
  const release: () => Held<T> | null = useCallback((): Held<T> | null => {
    const h: Held<T> | null = held.current;
    if (h === null) return null;
    held.current = null;
    if (h.frame !== 0) frames.cancel(h.frame);
    h.unlisten();
    if (h.by.hasPointerCapture(h.pointer)) h.by.releasePointerCapture(h.pointer);
    return h;
  }, [frames]);
  const giveBack: () => void = useCallback((): void => {
    const h: Held<T> | null = release();
    if (h !== null && h.moved) h.rules.back();
  }, [release]);

  const take: PointerHold<T>['take'] = useCallback((event: ReactPointerEvent<HTMLElement>, rules: HoldRules<T>): void => {
    if (held.current !== null || event.button !== 0) return;
    const by: HTMLElement = event.currentTarget;
    by.setPointerCapture(event.pointerId);
    selectNothingInThisPress();
    const onKey = (key: KeyboardEvent): void => {
      if (key.key !== 'Escape') return;
      // This Escape is the hold's: it closes and steps back from nothing else.
      key.preventDefault();
      key.stopPropagation();
      giveBack();
    };
    window.addEventListener('keydown', onKey, true);
    held.current = {
      rules, pointer: event.pointerId, from: { x: event.clientX, y: event.clientY }, by, moved: false, now: rules.start, frame: 0,
      unlisten: (): void => window.removeEventListener('keydown', onKey, true),
    };
  }, [giveBack]);

  const on: PointerHold<T>['on'] = useMemo((): PointerHold<T>['on'] => {
    const mine = (event: ReactPointerEvent<HTMLElement>): Held<T> | null => (held.current?.pointer === event.pointerId ? held.current : null);
    return {
      onPointerMove: (event: ReactPointerEvent<HTMLElement>): void => {
        const h: Held<T> | null = mine(event);
        if (h === null) return;
        const by: Point = { x: event.clientX - h.from.x, y: event.clientY - h.from.y };
        if (!h.moved) {
          if (Math.max(Math.abs(by.x), Math.abs(by.y)) <= h.rules.slop) return;
          h.moved = true;
          h.rules.lift();
        }
        h.now = h.rules.at(by);
        if (h.frame === 0) h.frame = frames.request((): void => { h.frame = 0; h.rules.write(h.now); });
      },
      onPointerUp: (event: ReactPointerEvent<HTMLElement>): void => {
        if (mine(event) === null) return;
        const h: Held<T> | null = release();
        if (h === null || !h.moved) return;
        h.rules.write(h.now);
        h.rules.drop(h.now);
      },
      onPointerCancel: (event: ReactPointerEvent<HTMLElement>): void => { if (mine(event) !== null) giveBack(); },
    };
  }, [frames, release, giveBack]);

  // A thing that goes away while held leaves nothing listening and no frame asked for.
  useEffect((): (() => void) => (): void => { release(); }, [release]);

  return useMemo((): PointerHold<T> => ({ take, letGo: giveBack, on }), [take, giveBack, on]);
}

/**
 * The ground under a pointer: a press on an icon chooses it, two open it with a mouse and one tap
 * does on a touch screen; an icon taken hold of brings everything chosen with it and shows where
 * each would land; a press on the bare ground draws a band that chooses what it touches. What
 * holding is, use-pointer-hold.ts says; where icons go, icon-grid.ts.
 *
 * While held, icons are slid by a transform and nothing is laid out; the document is told once, when
 * they are let go. They are first put back where they were, so the slide to where they land is the
 * same transform's, from under the pointer.
 */
import { useCallback, useRef, useState, type MouseEvent, type MutableRefObject, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { aimedAt, NONE_CHOSEN, pressed, type Chosen } from '@/lib/desktop/icon-choice';
import { movedTo, spotOf, underBand, type Spot } from '@/lib/desktop/icon-grid';
import type { Cell, IconPlace } from '@/lib/desktop/window-types';
import type { GroundModel } from '../../ground-model';
import { FINGER_SLOP } from '../../use-held-menu';
import { slideTo } from './ground-boxes';
import { usePointerHold, type HoldRules, type Point, type PointerHold } from './use-pointer-hold';

/** Up to this many px a press is a click, not a move: a finger is less steady than a mouse. */
const SLOP_MOUSE: number = 4;
const NOWHERE: readonly IconPlace[] = [];

const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((key: string, i: number): boolean => key === b[i]);
const adds = (event: MouseEvent | ReactPointerEvent): boolean => event.shiftKey || event.ctrlKey || event.metaKey;

export interface GroundPointer {
  /** Where what is held would land. */
  readonly lands: readonly IconPlace[];
  readonly onIcon: { readonly press: (key: string) => (event: ReactPointerEvent<HTMLElement>) => void; readonly click: (key: string) => (event: MouseEvent) => void; readonly twice: () => void };
  readonly onGround: { readonly press: (event: ReactPointerEvent<HTMLElement>) => void };
  readonly on: PointerHold<unknown>['on'];
  /** A menu was asked for: what was pressed is not held, nor clicked when it is let go. */
  readonly menuOpened: () => void;
  /** An icon's place in the page, for the arrow keys and the menu key to go to. */
  readonly elementOf: (key: string) => HTMLElement | null;
}

export function useGroundPointer(ground: GroundModel, room: RefObject<HTMLElement>, band: RefObject<HTMLElement>): GroundPointer {
  const icons: PointerHold<Point> = usePointerHold<Point>();
  const [lands, setLands] = useState<readonly IconPlace[]>(NOWHERE);
  // How the last press was made, and whether it became something else than a click.
  const by: MutableRefObject<string | null> = useRef<string | null>(null);
  const spent: MutableRefObject<boolean> = useRef<boolean>(false);
  const { take, letGo, on } = icons;

  const elementOf: (key: string) => HTMLElement | null = useCallback((key: string): HTMLElement | null => room.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`) ?? null, [room]);

  const carrying = (keys: readonly string[], slop: number): HoldRules<Point> => {
    const { layout, grid, spans, place } = ground;
    const held: { readonly el: HTMLElement; readonly at: Spot }[] = keys.flatMap((key: string): { el: HTMLElement; at: Spot }[] => {
      const [el, cell]: readonly [HTMLElement | null, Cell | undefined] = [elementOf(key), layout.get(key)];
      return el === null || cell === undefined ? [] : [{ el, at: spotOf(cell, grid) }];
    });
    let landing: readonly IconPlace[] = [];
    let step: string = '0,0';
    const settle = (): void => { held.forEach(({ el, at }): void => { delete el.dataset.held; el.style.transform = slideTo(at); }); setLands(NOWHERE); };
    return {
      start: { x: 0, y: 0 }, slop,
      lift: (): void => { spent.current = true; held.forEach(({ el }): void => { el.dataset.held = 'true'; }); },
      at: (moved: Point): Point => {
        const to: Cell = { c: Math.round(moved.x / grid.w), r: Math.round(moved.y / grid.h) };
        if (step !== `${to.c},${to.r}`) {
          step = `${to.c},${to.r}`;
          landing = movedTo(layout, keys, to, grid, spans);
          setLands(landing);
        }
        return moved;
      },
      write: (moved: Point): void => held.forEach(({ el, at }): void => { el.style.transform = slideTo({ x: at.x + moved.x, y: at.y + moved.y }); }),
      drop: (): void => { settle(); place(landing); },
      back: settle,
    };
  };

  const banding = (from: Spot, more: boolean): HoldRules<Point> => {
    const { layout, grid, spans, chosen, choose } = ground;
    const before: readonly string[] = more ? chosen.keys : [];
    let within: readonly string[] = before;
    const box: HTMLElement | null = band.current;
    const end = (): void => { if (box !== null) box.hidden = true; };
    return {
      start: from, slop: SLOP_MOUSE,
      lift: (): void => { spent.current = true; if (box !== null) box.hidden = false; },
      at: (moved: Point): Point => {
        const to: Point = { x: from.x + moved.x, y: from.y + moved.y };
        const keys: string[] = [...new Set([...before, ...underBand(layout, from, to, grid).filter((key: string): boolean => !spans.has(key))])];
        if (!same(keys, within)) { within = keys; choose({ keys, at: keys[keys.length - 1] ?? null }); }
        return to;
      },
      write: (to: Point): void => {
        if (box !== null) Object.assign(box.style, { left: `${Math.min(from.x, to.x)}px`, top: `${Math.min(from.y, to.y)}px`, width: `${Math.abs(to.x - from.x)}px`, height: `${Math.abs(to.y - from.y)}px` });
      },
      drop: end,
      back: (): void => { end(); choose(chosen); },
    };
  };

  const begin = (event: ReactPointerEvent<HTMLElement>): void => { by.current = event.pointerType; spent.current = false; };
  const { chosen, choose, run } = ground;
  return {
    lands, on, elementOf,
    menuOpened: (): void => { spent.current = true; letGo(); },
    onIcon: {
      press: (key: string) => (event: ReactPointerEvent<HTMLElement>): void => {
        begin(event);
        const touch: boolean = event.pointerType === 'touch';
        const next: Chosen = !touch && adds(event) ? pressed(chosen, key, true) : aimedAt(chosen, key);
        if (event.button !== 0) return;
        if (!touch) choose(next);
        if (next.keys.includes(key)) take(event, carrying(next.keys, touch ? FINGER_SLOP : SLOP_MOUSE));
      },
      click: (key: string) => (event: MouseEvent): void => {
        event.stopPropagation();
        if (spent.current) { spent.current = false; return; }
        // A tap opens an icon. So does a click no pointer made: a screen reader's.
        if (by.current !== 'mouse' && !ground.spans.has(key)) { by.current = null; choose({ keys: [key], at: key }); run({ kind: 'open', keys: [key] }, null); return; }
        if (!adds(event)) choose({ keys: [key], at: key });
      },
      twice: (): void => { if (by.current === 'mouse' && chosen.at !== null) run({ kind: 'open', keys: chosen.keys }, null); },
    },
    onGround: {
      press: (event: ReactPointerEvent<HTMLElement>): void => {
        // An icon's own press comes up through the ground: a long press is timed there.
        if ((event.target as Element).closest('[data-key]') !== null) return;
        begin(event);
        const box: DOMRect | undefined = room.current?.getBoundingClientRect();
        if (event.button === 0 && !adds(event)) choose(NONE_CHOSEN);
        if (event.button !== 0 || event.pointerType === 'touch' || box === undefined || room.current === null) return;
        take(event, banding({ x: event.clientX - box.left + room.current.scrollLeft, y: event.clientY - box.top + room.current.scrollTop }, adds(event)));
      },
    },
  };
}

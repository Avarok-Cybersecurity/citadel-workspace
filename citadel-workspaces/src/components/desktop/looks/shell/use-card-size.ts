/**
 * A card made larger or smaller by its corner: it follows the pointer, the places it would take are
 * shown under it, and let go it settles into them. The arrow keys on the corner do the same, a place
 * at a time.
 */
import { useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import { cardSize, type CardSize } from '@/lib/desktop/desk-cards';
import type { MotionTier } from '@/lib/motion-tier';
import type { GroundModel } from '../../ground-model';
import { pxOf, type Px } from './ground-boxes';
import { usePointerHold, type HoldRules, type Point, type PointerHold } from './use-pointer-hold';

const SETTLE_MS: number = 140;
const EASING: string = 'cubic-bezier(0.2, 0.7, 0.3, 1)';
/** Smaller than this it would show no text while it is held. */
const LEAST: Px = { w: 160, h: 120 };
const WAYS: Readonly<Record<string, CardSize>> = { ArrowLeft: { c: -1, r: 0 }, ArrowRight: { c: 1, r: 0 }, ArrowUp: { c: 0, r: -1 }, ArrowDown: { c: 0, r: 1 } };

interface CardSizing {
  readonly ground: GroundModel;
  /** What it was given, and what of that this desktop shows. */
  readonly size: CardSize;
  readonly shown: CardSize;
  /** The box on the ground, and the card in it. */
  readonly box: RefObject<HTMLElement>;
  readonly card: RefObject<HTMLElement>;
  readonly tier: MotionTier;
  readonly onSize: (size: CardSize) => void;
}
export interface CardResize {
  /** The places it would take if it were let go now; null while it is not held. */
  readonly landing: CardSize | null;
  readonly press: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onKey: (event: KeyboardEvent<HTMLElement>) => void;
  readonly on: PointerHold<unknown>['on'];
}

const same = (a: CardSize | null, b: CardSize): boolean => a?.c === b.c && a.r === b.r;

export function useCardSize({ ground, size, shown, box, card, tier, onSize }: CardSizing): CardResize {
  const { take, on }: PointerHold<Px> = usePointerHold<Px>();
  const [landing, setLanding] = useState<CardSize | null>(null);
  const { grid } = ground;
  const start: Px = pxOf(shown, ground);
  /** `size` changed by as many places as it was drawn out: a phone shows it full width, and that is not what it was given. */
  const by = (places: CardSize): CardSize => cardSize({ c: grid.across ? size.c : shown.c + places.c, r: shown.r + places.r });
  const drawn = (of: CardSize): CardSize => ({ c: grid.across ? shown.c : Math.min(of.c, grid.cols), r: of.r });

  /** From how large it was to how large it is now, as a picture of itself. */
  const settle = (from: Px, to: CardSize): void => {
    const now: Px = pxOf(drawn(to), ground);
    if (tier === 'full') card.current?.animate([{ transform: `scale(${from.w / now.w}, ${from.h / now.h})`, transformOrigin: '0 0' }, { transform: 'none', transformOrigin: '0 0' }], { duration: SETTLE_MS, easing: EASING });
  };
  const write = (now: Px): void => { if (box.current !== null) Object.assign(box.current.style, { width: `${now.w}px`, height: `${now.h}px` }); };
  const rules: HoldRules<Px> = {
    start, slop: 2,
    lift: (): void => { if (box.current !== null) box.current.dataset.held = 'size'; },
    at: (moved: Point): Px => {
      const next: Px = { w: grid.across ? start.w : Math.max(LEAST.w, start.w + moved.x), h: Math.max(LEAST.h, start.h + moved.y) };
      const to: CardSize = drawn(by({ c: Math.round((next.w - start.w) / grid.w), r: Math.round((next.h - start.h) / grid.h) }));
      setLanding((was: CardSize | null): CardSize => (was !== null && same(was, to) ? was : to));
      return next;
    },
    write,
    drop: (last: Px): void => {
      const to: CardSize = by({ c: Math.round((last.w - start.w) / grid.w), r: Math.round((last.h - start.h) / grid.h) });
      if (box.current !== null) delete box.current.dataset.held;
      write(start);
      setLanding(null);
      onSize(to);
      settle(last, to);
    },
    back: (): void => { if (box.current !== null) delete box.current.dataset.held; write(start); setLanding(null); },
  };
  return {
    landing, on,
    press: (event: ReactPointerEvent<HTMLElement>): void => { event.stopPropagation(); take(event, rules); },
    onKey: (event: KeyboardEvent<HTMLElement>): void => {
      const way: CardSize | undefined = WAYS[event.key];
      if (way === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      const to: CardSize = by(way);
      if (same(size, to)) return;
      onSize(to);
      settle(start, to);
    },
  };
}

/**
 * Keeps the person's view still under other people's edits. The caret is scrolled into view only
 * after a local command or report: a peer's update that moves the caret (because the person's
 * own text moved) never scrolls to it. And the content at the viewport's top is the scroll
 * anchor: after a peer's update the view scrolls by exactly how far that content moved, so a
 * line typed or a paragraph split above the viewport leaves what the person sees where it was.
 */
import { useEffect, useLayoutEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import type { AnchorMove, PageRect, StateOrigin } from '@/lib/cdoc/editor/controller';
import type { PagePoint } from '@/lib/cdoc/editor/input/pointer';
import { columnTop, revealScrollTop, pointAtColumnY, type PageLayout } from './page-layout';

/** Room kept between the caret and the viewport's top or bottom when it is scrolled into view, CSS px. */
const CARET_MARGIN_PX: number = 24;

export interface SteadyViewInput {
  readonly scroller: RefObject<HTMLDivElement>;
  readonly layout: PageLayout | null;
  /** CSS px per Pt100. */
  readonly css: number;
  /** The viewport's scrollTop and height as last measured. */
  readonly viewTop: number;
  readonly viewHeight: number;
  readonly caret: PageRect | null;
  readonly origin: StateOrigin | null;
  readonly anchorScrollAt: ((points: readonly PagePoint[]) => void) | null;
  /** Subscribes to every peer's update's anchor move: React may render only the last of a burst of states. */
  readonly anchorMoves: ((listener: (move: AnchorMove) => void) => () => void) | null;
}

function samePlace(a: PageRect | null, b: PageRect | null): boolean {
  if (a === null || b === null) return a === b;
  return a.page === b.page && a.rect.x === b.rect.x && a.rect.y === b.rect.y && a.rect.height === b.rect.height;
}

export function useSteadyView({ scroller, layout, css, viewTop, viewHeight, caret, origin, anchorScrollAt, anchorMoves }: SteadyViewInput): void {
  // Only a caret that moved is revealed; a zoom, a relayout, or a state that left it where it
  // was (every viewport report answers with one) under a caret the person scrolled away from
  // is not, and neither is a caret a peer's update moved.
  const revealed: MutableRefObject<PageRect | null> = useRef<PageRect | null>(null);
  useEffect((): void => {
    if (samePlace(revealed.current, caret)) return;
    revealed.current = caret;
    const el: HTMLDivElement | null = scroller.current;
    if (el === null || caret === null || layout === null || origin?.kind !== 'local') return;
    const top: number | null = columnTop(layout, caret, css);
    if (top === null) return;
    const to: number | null = revealScrollTop(top, top + caret.rect.height * css, el.scrollTop, el.clientHeight, CARET_MARGIN_PX);
    if (to !== null) el.scrollTop = to;
  }, [caret, origin, layout, css, scroller]);

  const moves: MutableRefObject<AnchorMove[]> = useRef<AnchorMove[]>([]);
  // What a whole-pixel scrollTop (WebKit's) could not take of the shifts so far: carried into the
  // next, so the rounding never adds up to a visible drift.
  const residue: MutableRefObject<number> = useRef<number>(0);
  useEffect((): (() => void) | undefined => anchorMoves?.((move: AnchorMove): void => { moves.current.push(move); }), [anchorMoves]);
  // Before paint, so the moved text and the scroll that follows it land in one frame.
  useLayoutEffect((): void => {
    const pending: AnchorMove[] = moves.current;
    moves.current = [];
    const el: HTMLDivElement | null = scroller.current;
    if (el === null || layout === null) return;
    let shift: number = 0;
    for (const { before, after } of pending) {
      const from: number | null = columnTop(layout, before, css);
      const to: number | null = columnTop(layout, after, css);
      if (from !== null && to !== null) shift += to - from;
    }
    if (shift === 0) return;
    const target: number = el.scrollTop + shift + residue.current;
    el.scrollTop = target;
    residue.current = target - el.scrollTop;
  }, [origin, layout, css, scroller]);

  // The anchors follow the viewport as the person scrolls: its top line first, its middle line
  // for when the top one crosses a page break (scroll-anchor.ts).
  useEffect((): void => {
    if (layout === null || anchorScrollAt === null) return;
    const points: PagePoint[] = [viewTop, viewTop + viewHeight / 2]
      .map((at: number): PagePoint | null => pointAtColumnY(layout, at, css))
      .filter((p: PagePoint | null): p is PagePoint => p !== null);
    if (points.length > 0) anchorScrollAt(points);
  }, [layout, viewTop, viewHeight, css, anchorScrollAt]);
}

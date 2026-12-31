/**
 * An icon growing into a card, and the card going back into its icon: one movement, played forwards
 * or backwards, so what is asked half way turns round where it is. Only transform and opacity move;
 * the card is laid out once, at its full size. Under lite motion it fades; with motion off it is there.
 */
import { useLayoutEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import type { Spot } from '@/lib/desktop/icon-grid';
import type { MotionTier } from '@/lib/motion-tier';

const GROW_MS: number = 260;
/** Going back is a little quicker than coming. */
const LEAVE_RATE: number = 260 / 240;
const EASING: string = 'cubic-bezier(0.2, 0.7, 0.3, 1)';
/** How large an icon's picture is beside a card, and where its middle is from the top of its place. */
const ICON_SCALE: number = 0.28;
export const ICON_MIDDLE_Y: number = 30;

interface CardMotion {
  readonly card: RefObject<HTMLElement>;
  /** Null for a card that stood here already; `from` a box on the page, or null for its own icon's place. */
  readonly entrance: { readonly from: DOMRect | null } | null;
  /** How far its icon's place is from the card's own, across and down: a card at the foot stands higher than its icon did. */
  readonly icon: Spot;
  readonly leaving: boolean;
  /** The middle of an icon's place, across. */
  readonly middleX: number;
  readonly tier: MotionTier;
  readonly onArrived: () => void;
  readonly onLeft: () => void;
}

function keyframes(card: HTMLElement, from: DOMRect | null, icon: Spot, middleX: number, tier: MotionTier): Keyframe[] {
  if (tier === 'lite') return [{ opacity: 0 }, { opacity: 1 }];
  const box: DOMRect | null = from === null ? null : card.getBoundingClientRect();
  const [dx, dy]: readonly [number, number] = from === null || box === null ? [icon.x, icon.y] : [from.left + from.width / 2 - box.left - middleX, from.top + from.height / 2 - box.top - ICON_MIDDLE_Y];
  return [{ transform: `translate3d(${dx}px, ${dy}px, 0) scale(${ICON_SCALE})`, opacity: 0.2 }, { transform: 'none', opacity: 1 }];
}

export function useCardMotion(motion: CardMotion): void {
  const { card, leaving } = motion;
  const latest: MutableRefObject<CardMotion> = useRef<CardMotion>(motion);
  latest.current = motion;
  const running: MutableRefObject<Animation | null> = useRef<Animation | null>(null);

  useLayoutEffect((): (() => void) | undefined => {
    const el: HTMLElement | null = card.current;
    const { entrance, icon, middleX, tier } = latest.current;
    if (el === null || entrance === null) return undefined;
    if (tier === 'off') { latest.current.onArrived(); return undefined; }
    const run: Animation = el.animate(keyframes(el, entrance.from, icon, middleX, tier), { duration: GROW_MS, easing: EASING });
    running.current = run;
    run.onfinish = (): void => { running.current = null; latest.current.onArrived(); };
    return (): void => { running.current = null; run.cancel(); };
  }, [card]);

  useLayoutEffect((): (() => void) | undefined => {
    const el: HTMLElement | null = card.current;
    if (!leaving || el === null) return undefined;
    const { icon, middleX, tier } = latest.current;
    if (tier === 'off') { latest.current.onLeft(); return undefined; }
    const run: Animation = running.current ?? el.animate(keyframes(el, null, icon, middleX, tier), { duration: GROW_MS, easing: EASING, fill: 'both' });
    if (running.current === null) run.currentTime = GROW_MS;
    run.effect?.updateTiming({ fill: 'both' });
    run.updatePlaybackRate(-LEAVE_RATE);
    run.play();
    run.onfinish = (): void => latest.current.onLeft();
    return (): void => run.cancel();
  }, [card, leaving]);
}

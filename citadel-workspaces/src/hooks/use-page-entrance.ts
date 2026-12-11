/**
 * The node page's entrance when the page changes, in the direction the move
 * went (lib/page-direction.ts): a short slide with a fade for down and up, a
 * cross-fade for across.
 *
 * By the motion tier (useMotionTier), the same rule as the sidebar's tree: full
 * slides; lite keeps only the opacity fade, nothing transformed; off -- the OS
 * asking for reduced motion, or Animations off -- is still. Played with the Web
 * Animations API on the page's own element, so nothing remounts (an open editor
 * keeps its state) and no tailwindcss-animate variable is touched.
 *
 * Phones only (`enabled`): there the drawer stays open while the tree is walked
 * and the page beside it is the only thing that shows the move. On a desktop
 * the focused tree glides in full view beside the page, and a second motion in
 * the wide pane would say the same thing twice.
 */
import { useLayoutEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import type { DomainNode } from '@/components/layout/sidebar/tree-node-types';
import { MOTION_SECONDS } from '@/lib/motion';
import type { MotionTier } from '@/lib/motion-tier';
import { pageDirection, type PageDirection } from '@/lib/page-direction';

/** How far the page travels as it enters, in CSS px: enough to read a side, not to sweep the screen. */
export const ENTRANCE_SHIFT_PX: number = 32;

/** The entrance keyframes for a move, or null when nothing should move. */
export function entranceKeyframes(direction: PageDirection, tier: MotionTier): Keyframe[] | null {
  if (direction === 'none' || tier === 'off') return null;
  if (tier === 'lite' || direction === 'across') return [{ opacity: 0 }, { opacity: 1 }];
  const from: number = direction === 'down' ? ENTRANCE_SHIFT_PX : -ENTRANCE_SHIFT_PX;
  return [{ opacity: 0, transform: `translateX(${from}px)` }, { opacity: 1, transform: 'translateX(0)' }];
}

export function usePageEntrance(
  page: RefObject<HTMLElement>,
  nodeId: string | null,
  nodes: Readonly<Record<string, DomainNode>>,
  tier: MotionTier,
  enabled: boolean,
): void {
  const shown: MutableRefObject<string | null> = useRef<string | null>(nodeId);
  const latest: MutableRefObject<{ nodes: Readonly<Record<string, DomainNode>>; tier: MotionTier; enabled: boolean }> = useRef({ nodes, tier, enabled });
  latest.current = { nodes, tier, enabled };
  useLayoutEffect((): (() => void) | undefined => {
    const from: string | null = shown.current;
    shown.current = nodeId;
    const el: HTMLElement | null = page.current;
    if (!latest.current.enabled || el === null || typeof el.animate !== 'function') return undefined;
    const frames: Keyframe[] | null = entranceKeyframes(pageDirection(latest.current.nodes, from, nodeId), latest.current.tier);
    if (frames === null) return undefined;
    const run: Animation = el.animate(frames, { duration: MOTION_SECONDS.layout * 1000, easing: 'cubic-bezier(0.2, 0, 0, 1)' });
    return (): void => run.cancel();
  }, [nodeId, page]);
}

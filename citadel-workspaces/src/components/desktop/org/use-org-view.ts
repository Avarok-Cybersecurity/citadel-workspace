/**
 * The view of the graph under the hand: drag the ground, scroll, Ctrl and scroll or pinch to zoom.
 * It is written to the page as one transform, at most once a frame, and React renders only when a move ends or names change size.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import type { OrgLayout } from '@/lib/desktop/org-layout';
import { bounded, FAR_K, zoomed, type OrgView } from '@/lib/desktop/org-view';
import type { Area } from '@/lib/desktop/window-types';
import { useDeskPorts, type FramePort } from '../desk-ports';

export interface OrgViewLive { readonly now: () => OrgView; /** As it was when last at rest. */ readonly rest: OrgView; readonly to: (view: OrgView, glide: boolean) => void }
const REST_MS: number = 120;
/** Three frames in a row slower than this, and the blur behind the glass goes. */
const SLOW_MS: number = 20;

export function useOrgView(stage: RefObject<HTMLElement>, world: RefObject<HTMLElement>, layout: OrgLayout, area: Area, first: () => OrgView): OrgViewLive {
  const { frames, clock }: { frames: FramePort; clock: ReturnType<typeof useDeskPorts>['clock'] } = useDeskPorts();
  const [rest, setRest] = useState<OrgView>(first);
  const view: MutableRefObject<OrgView> = useRef<OrgView>(rest);
  const known: MutableRefObject<{ layout: OrgLayout; area: Area }> = useRef({ layout, area });
  known.current = { layout, area };
  const frame: MutableRefObject<number> = useRef<number>(0);
  const slow: MutableRefObject<number> = useRef<number>(0);
  const timing: MutableRefObject<number> = useRef<number>(0);
  const resting: MutableRefObject<() => void> = useRef<() => void>((): void => undefined);

  const paint: () => void = useCallback((): void => {
    frame.current = 0;
    const at: number = performance.now();
    // How long this frame takes is known at the one after it, asked for here: a hand that rests between moves is not a slow frame.
    frames.cancel(timing.current);
    if (stage.current !== null && stage.current.dataset.plain !== 'true') timing.current = frames.request((): void => {
      slow.current = performance.now() - at > SLOW_MS ? slow.current + 1 : 0;
      if (slow.current >= 3 && stage.current !== null) stage.current.dataset.plain = 'true';
    });
    const { x, y, k }: OrgView = view.current;
    if (world.current !== null) world.current.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${k})`;
    // Only names seen from afar are sized by it: near, writing it would restyle every place in every frame for nothing.
    if (stage.current !== null && (k < FAR_K || stage.current.dataset.far !== 'false')) { stage.current.dataset.far = String(k < FAR_K); stage.current.style.setProperty('--org-k', (Math.round(k * 20) / 20 || 0.05).toFixed(2)); }
  }, [frames, stage, world]);
  const to: OrgViewLive['to'] = useCallback((next: OrgView, glide: boolean): void => {
    view.current = bounded(next, known.current.layout, known.current.area);
    if (world.current !== null) world.current.dataset.glide = String(glide);
    if (frame.current === 0) frame.current = frames.request(paint);
    resting.current();
    if (glide) { setRest(view.current); return; }
    resting.current = clock.after(REST_MS, (): void => setRest(view.current));
  }, [frames, clock, paint, world]);
  useEffect((): (() => void) => { paint(); return (): void => { resting.current(); frames.cancel(timing.current); if (frame.current !== 0) frames.cancel(frame.current); }; }, [paint, frames]);

  useEffect((): (() => void) | undefined => {
    const el: HTMLElement | null = stage.current;
    if (el === null) return undefined;
    const fingers: Map<number, { x: number; y: number }> = new Map();
    let moved: boolean = false;
    const local = (e: { clientX: number; clientY: number }): { x: number; y: number } => { const r: DOMRect = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const onDown = (e: PointerEvent): void => {
      if (e.button !== 0 || !(e.target instanceof Element) || e.target.closest('.org-card, .org-head, .org-tools, .org-x, .org-fold') !== null) return;
      // A mouse on a place presses it; a finger may start a drag anywhere.
      if (e.pointerType === 'mouse' && e.target.closest('button') !== null) return;
      fingers.set(e.pointerId, local(e));
      moved = false;
    };
    const onMove = (e: PointerEvent): void => {
      const was: { x: number; y: number } | undefined = fingers.get(e.pointerId);
      if (was === undefined) return;
      const is: { x: number; y: number } = local(e);
      if (!moved && Math.hypot(is.x - was.x, is.y - was.y) < 6) return;
      if (!moved) { moved = true; el.setPointerCapture(e.pointerId); }
      const other: { x: number; y: number } | undefined = [...fingers].find(([id]: [number, unknown]): boolean => id !== e.pointerId)?.[1];
      fingers.set(e.pointerId, is);
      const v: OrgView = view.current;
      if (other === undefined) { to({ ...v, x: v.x + is.x - was.x, y: v.y + is.y - was.y }, false); return; }
      const by: number = Math.hypot(is.x - other.x, is.y - other.y) / Math.max(1, Math.hypot(was.x - other.x, was.y - other.y));
      const z: OrgView = zoomed(v, by, (was.x + other.x) / 2, (was.y + other.y) / 2);
      to({ ...z, x: z.x + (is.x - was.x) / 2, y: z.y + (is.y - was.y) / 2 }, false);
    };
    const onUp = (e: PointerEvent): void => { fingers.delete(e.pointerId); };
    const onWheel = (e: WheelEvent): void => {
      if (e.target instanceof Element && e.target.closest('.org-card') !== null) return;
      e.preventDefault();
      const at: { x: number; y: number } = local(e);
      const v: OrgView = view.current;
      to(e.ctrlKey ? zoomed(v, Math.exp(-e.deltaY * 0.01), at.x, at.y) : { ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }, false);
    };
    el.addEventListener('pointerdown', onDown); el.addEventListener('pointermove', onMove); el.addEventListener('pointerup', onUp); el.addEventListener('pointercancel', onUp);
    el.addEventListener('wheel', onWheel, { passive: false });
    return (): void => { el.removeEventListener('pointerdown', onDown); el.removeEventListener('pointermove', onMove); el.removeEventListener('pointerup', onUp); el.removeEventListener('pointercancel', onUp); el.removeEventListener('wheel', onWheel); };
  }, [stage, to]);
  return useMemo((): OrgViewLive => ({ now: (): OrgView => view.current, rest, to }), [rest, to]);
}

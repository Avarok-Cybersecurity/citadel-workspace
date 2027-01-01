/**
 * A window in the hand, beyond the desktop it was taken from: the stages at an edge, the desktop
 * it travels to, a marker in the bar it waits over, and the organisation. The hold itself
 * is use-pointer-hold.ts; what a window does on its own desktop is use-window-pointer.ts.
 */
import { useCallback, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { WindowAt } from '@/lib/desktop/desks';
import { snapOf, type HoldZone } from '@/lib/desktop/edge-hold';
import type { Area, Rect, WindowMode } from '@/lib/desktop/window-types';
import { useDeskPorts, type ClockPort } from '../../desk-ports';
import type { StripShell } from '../../strip-shell';
import { useEdgeHold, type EdgeHold, type EdgeStage } from './use-edge-hold';

/** What the open organisation does with a window held over it; it registers itself here while it is drawn. */
export interface OrgDrop { readonly over: (x: number, y: number) => void; /** Let go over it: put in the place under the pointer, or given back. */ readonly drop: (window: WindowAt) => void; readonly cancel: () => void }
export type Snap = Exclude<WindowMode, 'normal'>;

export interface WindowHand {
  readonly held: WindowAt | null;
  readonly stage: EdgeStage | null;
  readonly orgDrop: MutableRefObject<OrgDrop | null>;
  readonly lift: (window: WindowAt) => void;
  /** Where the pointer is: in the desktop's own px, and on the page. */
  readonly track: (at: { readonly x: number; readonly y: number }, page: { readonly x: number; readonly y: number }, area: Area) => void;
  /** Whether it is over the organisation, and so drawn small beside the pointer. */
  readonly small: () => boolean;
  /** Let go: the snap it takes on the desktop it came from, or 'placed' when that is not where it is now. */
  readonly drop: (last: Rect) => Snap | 'placed' | null;
  readonly back: () => void;
}

const MARK_WAIT_MS: number = 600;
const nothing = (): void => undefined;

export function useWindowHand(strip: StripShell, orgOpen: boolean, openOrg: () => void): WindowHand {
  const clock: ClockPort = useDeskPorts().clock;
  const [held, setHeld] = useState<WindowAt | null>(null);
  const now: MutableRefObject<{ strip: StripShell; orgOpen: boolean; openOrg: () => void; held: WindowAt | null; from: string }> = useRef({ strip, orgOpen, openOrg, held: null as WindowAt | null, from: strip.current });
  now.current = { ...now.current, strip, orgOpen, openOrg };
  const orgDrop: MutableRefObject<OrgDrop | null> = useRef<OrgDrop | null>(null);
  const waiting: MutableRefObject<{ mark: string | null; cancel: () => void }> = useRef({ mark: null as string | null, cancel: nothing });
  const onGo: (zone: HoldZone) => void = useCallback((zone: HoldZone): void => {
    if (zone === 'top') now.current.openOrg();
    else now.current.strip.act({ kind: 'step', side: zone, make: true });
  }, []);
  const edge: EdgeHold = useEdgeHold(onGo, useCallback((): void => now.current.strip.near(), []));
  const { track: trackEdge, end: endEdge, stage } = edge;

  const wait: (mark: string | null) => void = useCallback((mark: string | null): void => {
    if (waiting.current.mark === mark) return;
    waiting.current.cancel();
    waiting.current = { mark, cancel: mark === null ? nothing : clock.after(MARK_WAIT_MS, (): void => now.current.strip.act({ kind: 'go', to: mark })) };
  }, [clock]);

  const calls: Omit<WindowHand, 'held' | 'stage'> = useMemo((): Omit<WindowHand, 'held' | 'stage'> => {
    const finish = (): void => { wait(null); now.current.held = null; setHeld(null); };
    return {
      orgDrop,
      lift: (window: WindowAt): void => { now.current.held = window; now.current.from = now.current.strip.current; setHeld(window); },
      track: (at, page, area): void => {
        if (now.current.orgOpen) { endEdge(); wait(null); orgDrop.current?.over(page.x, page.y); return; }
        const below: Element | null = at.y > area.h || at.y < 0 ? document.elementsFromPoint(page.x, page.y).find((e: Element): boolean => e.closest('[data-desk-mark]') !== null)?.closest('[data-desk-mark]') ?? null : null;
        wait(below?.getAttribute('data-desk-mark') ?? null);
        trackEdge(at.x, at.y, area);
      },
      small: (): boolean => now.current.orgOpen,
      drop: (last: Rect): Snap | 'placed' | null => {
        const window: WindowAt | null = now.current.held;
        const zone: HoldZone | null = endEdge();
        const to: string = now.current.strip.current;
        const inOrg: boolean = now.current.orgOpen;
        if (inOrg && window !== null) orgDrop.current?.drop(window);
        finish();
        if (inOrg) return 'placed';
        const snap: Snap | null = zone === null ? null : snapOf(zone);
        if (window === null || to === window.desk) return snap;
        now.current.strip.carry(window, to, { rect: last, mode: snap ?? 'normal' });
        return 'placed';
      },
      back: (): void => {
        endEdge();
        orgDrop.current?.cancel();
        const from: string = now.current.from;
        finish();
        now.current.strip.act({ kind: 'go', to: from });
      },
    };
  }, [endEdge, trackEdge, wait]);
  return useMemo((): WindowHand => ({ held, stage, ...calls }), [held, stage, calls]);
}

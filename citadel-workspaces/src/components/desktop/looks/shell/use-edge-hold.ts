/**
 * What holding a window at an edge comes to, live: the two stages of lib/desktop/edge-hold.ts on
 * the desktop's clock. The window tells it where the pointer is; it says what to show, and calls
 * `onGo` once when a hold is complete. It then waits until the pointer has left the edge.
 */
import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import { HOLD_AFTER_MS, HOLD_FILL_MS, zoneAt, type HoldZone } from '@/lib/desktop/edge-hold';
import type { Area } from '@/lib/desktop/window-types';
import { useDeskPorts, type ClockPort } from '../../desk-ports';

export interface EdgeStage { readonly zone: HoldZone; readonly filling: boolean }
export interface EdgeHold {
  readonly stage: EdgeStage | null;
  readonly track: (x: number, y: number, area: Area) => void;
  /** The hold is over; returns the edge it was let go at. */
  readonly end: () => HoldZone | null;
}

interface Live { zone: HoldZone | null; spent: boolean; cancel: () => void }
const nothing = (): void => undefined;

export function useEdgeHold(onGo: (zone: HoldZone) => void, onNear: () => void): EdgeHold {
  const clock: ClockPort = useDeskPorts().clock;
  const [stage, setStage] = useState<EdgeStage | null>(null);
  const live: MutableRefObject<Live> = useRef<Live>({ zone: null, spent: false, cancel: nothing });
  const told: MutableRefObject<{ onGo: (zone: HoldZone) => void; onNear: () => void }> = useRef({ onGo, onNear });
  told.current = { onGo, onNear };
  useEffect((): (() => void) => (): void => live.current.cancel(), []);

  const calls: Omit<EdgeHold, 'stage'> = useMemo((): Omit<EdgeHold, 'stage'> => {
    const reset = (zone: HoldZone | null): void => { live.current.cancel(); live.current = { zone, spent: false, cancel: nothing }; setStage(zone === null ? null : { zone, filling: false }); };
    const filled = (zone: HoldZone): void => { live.current = { zone, spent: true, cancel: nothing }; setStage(null); told.current.onGo(zone); };
    return {
      track: (x: number, y: number, area: Area): void => {
        const zone: HoldZone | null = zoneAt(x, y, area, live.current.zone);
        if (zone === live.current.zone) return;
        reset(zone);
        if (zone === null) return;
        live.current.cancel = clock.after(HOLD_AFTER_MS, (): void => {
          told.current.onNear();
          setStage({ zone, filling: true });
          live.current.cancel = clock.after(HOLD_FILL_MS, (): void => filled(zone));
        });
      },
      end: (): HoldZone | null => { const { zone, spent } = live.current; reset(null); return spent ? null : zone; },
    };
  }, [clock]);
  return useMemo((): EdgeHold => ({ stage, ...calls }), [stage, calls]);
}

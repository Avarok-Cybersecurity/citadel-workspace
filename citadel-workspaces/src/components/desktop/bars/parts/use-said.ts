/**
 * A name said after a touch: a control that shows only its picture says its name on pointing and
 * on keyboard focus, and a finger can do neither, so a press by touch shows the name for a moment.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject, type PointerEvent } from 'react';
import { useDeskPorts, type ClockPort } from '../../desk-ports';

/** Long enough to read a window's name, short enough to be gone before the next press. */
export const SAID_MS: number = 1800;

export interface Said { readonly 'data-said': 'true' | undefined; readonly onPointerDown: (event: PointerEvent) => void }

export function useSaid(): Said {
  const clock: ClockPort = useDeskPorts().clock;
  const [said, setSaid] = useState<boolean>(false);
  const stop: MutableRefObject<() => void> = useRef<() => void>((): void => undefined);
  useEffect((): (() => void) => (): void => stop.current(), []);
  const onPointerDown: (event: PointerEvent) => void = useCallback((event: PointerEvent): void => {
    if (event.pointerType !== 'touch') return;
    stop.current();
    setSaid(true);
    stop.current = clock.after(SAID_MS, (): void => setSaid(false));
  }, [clock]);
  return { 'data-said': said ? 'true' : undefined, onPointerDown };
}

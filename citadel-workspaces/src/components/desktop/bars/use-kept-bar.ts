/**
 * Which start bar an account chose: kept per account on this device, in a record of its own;
 * never chosen means the first bar. Reading it fetches no bar, so what only needs to know which
 * (a picture of the desktop) costs nothing more.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { BarId } from '@/lib/desktop/bars/bar-spec';
import { barOf, type KeptBar } from '@/lib/desktop/bars/kept-bar';
import type { BarPort } from '@/lib/desktop/desk-store';
import { errorLog } from '@/lib/debug-config';

export interface KeptBarNow {
  readonly chosen: BarId;
  /** False until the kept choice has been read: what it is until then is only the first bar. */
  readonly read: boolean;
  readonly choose: (id: BarId) => void;
}

export function useKeptBar(port: BarPort | null): KeptBarNow {
  const [held, setHeld] = useState<{ readonly kept: KeptBar; readonly read: boolean }>({ kept: null, read: port === null });
  const portRef: MutableRefObject<BarPort | null> = useRef<BarPort | null>(port);
  portRef.current = port;
  const portKey: string | null = port?.key ?? null;
  // A choice made before the kept one arrives wins over it.
  const decided: MutableRefObject<boolean> = useRef<boolean>(false);

  useEffect((): (() => void) | undefined => {
    const from: BarPort | null = portRef.current;
    if (portKey === null || from === null) return undefined;
    let live: boolean = true;
    from.load().then((kept: KeptBar): void => { if (live) setHeld((h): typeof h => ({ kept: decided.current ? h.kept : kept, read: true })); })
      .catch((error: unknown): void => { errorLog('Desktop', 'the start bar kept on this device could not be read', error); if (live) setHeld((h): typeof h => ({ ...h, read: true })); });
    return (): void => { live = false; };
  }, [portKey]);

  const choose: (id: BarId) => void = useCallback((id: BarId): void => {
    decided.current = true;
    setHeld({ kept: id, read: true });
    portRef.current?.save(id).catch((error: unknown): void => errorLog('Desktop', 'the start bar was not kept on this device', error));
  }, []);
  return { chosen: barOf(held.kept), read: held.read, choose };
}

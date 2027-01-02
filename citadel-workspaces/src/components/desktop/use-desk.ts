/**
 * One space's desktop for one account, live: the window manager's state (lib/desktop), what was
 * opened lately and the file browser's last folder, read once from where the account keeps them
 * on this device and written back a moment after each change. A space seen for the first time
 * opens on the launcher. The rules are the reducer's; this holds the state and does the keeping.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { withOpened, type DeskMemory, type KeptFolder } from '@/lib/desktop/desk-memory';
import type { DeskPort } from '@/lib/desktop/desk-store';
import { deskReducer } from '@/lib/desktop/window-reducer';
import { EMPTY_DESK, type Area, type DeskAction } from '@/lib/desktop/window-types';
import { errorLog } from '@/lib/debug-config';
import type { ClockPort } from './desk-ports';

export interface Desk {
  readonly memory: DeskMemory;
  /** Whether what was kept has been read: until then the memory says nothing about this space. */
  readonly loaded: boolean;
  /** The room windows have; null until it has been measured. */
  readonly area: Area | null;
  readonly setArea: (area: Area) => void;
  readonly dispatch: (action: DeskAction) => void;
  readonly setFolder: (folder: KeptFolder | null) => void;
  /** Where the desktop's own files are, once there is such a folder. */
  readonly setHome: (home: string) => void;
}

const NOTHING: DeskMemory = { desk: EMPTY_DESK, recents: [], folder: null, home: null };
/** How long after the last change the desktop is written: a drag is one write, not hundreds. */
export const SAVE_AFTER_MS: number = 400;

/** `of` is the desktop it belongs to: what one space holds is never shown, or kept, as another's. */
interface Held { readonly of: string | null; readonly memory: DeskMemory; readonly loaded: boolean; readonly first: boolean }
const untouched = (of: string | null): Held => ({ of, memory: NOTHING, loaded: of === null, first: of === null });
interface Unsaved { readonly port: DeskPort; readonly memory: DeskMemory }

export function useDesk(port: DeskPort | null, clock: ClockPort): Desk {
  const portKey: string | null = port?.key ?? null;
  const [held, setHeld] = useState<Held>(untouched(portKey));
  // Another space or account under the same pane: start from nothing until its own is read.
  if (held.of !== portKey) setHeld(untouched(portKey));
  const [area, setAreaState] = useState<Area | null>(null);
  const portRef: MutableRefObject<DeskPort | null> = useRef<DeskPort | null>(port);
  portRef.current = port;

  useEffect((): (() => void) | undefined => {
    const from: DeskPort | null = portRef.current;
    if (portKey === null || from === null) return undefined;
    let live: boolean = true;
    from.load().then((kept: DeskMemory | null): void => { if (live) setHeld({ of: portKey, memory: kept ?? NOTHING, loaded: true, first: kept === null }); })
      .catch((error: unknown): void => { errorLog('Desktop', 'the desktop kept on this device could not be read', error); if (live) setHeld({ of: portKey, memory: NOTHING, loaded: true, first: true }); });
    return (): void => { live = false; };
  }, [portKey]);

  const areaRef: MutableRefObject<Area | null> = useRef<Area | null>(area);
  const dispatch: (action: DeskAction) => void = useCallback((action: DeskAction): void => {
    const room: Area | null = areaRef.current;
    if (room === null) return;
    const at: number = clock.now();
    setHeld((h: Held): Held => {
      const desk: DeskMemory['desk'] = deskReducer(h.memory.desk, action, room);
      const recents: DeskMemory['recents'] = action.kind === 'open' ? withOpened(h.memory.recents, action.app, at) : h.memory.recents;
      return desk === h.memory.desk && recents === h.memory.recents ? h : { ...h, memory: { ...h.memory, desk, recents } };
    });
  }, [clock]);

  const setArea: (next: Area) => void = useCallback((next: Area): void => {
    if (areaRef.current !== null && areaRef.current.w === next.w && areaRef.current.h === next.h) return;
    areaRef.current = next;
    setAreaState(next);
    dispatch({ kind: 'fit' });
  }, [dispatch]);

  // A space seen for the first time opens on the launcher, once there is room to place it.
  const { loaded, first } = held;
  useEffect((): void => {
    if (!loaded || !first || area === null) return;
    setHeld((h: Held): Held => ({ ...h, first: false }));
    dispatch({ kind: 'open', app: { kind: 'launcher' }, reuse: true });
  }, [loaded, first, area, dispatch]);

  // Written a moment after the last change, and at once when the desktop goes away.
  const unsaved: MutableRefObject<Unsaved | null> = useRef<Unsaved | null>(null);
  const save: () => void = useCallback((): void => {
    const change: Unsaved | null = unsaved.current;
    unsaved.current = null;
    if (change !== null) change.port.save(change.memory).catch((error: unknown): void => errorLog('Desktop', 'the desktop was not kept on this device', error));
  }, []);
  const { memory } = held;
  const seen: MutableRefObject<DeskMemory | null> = useRef<DeskMemory | null>(null);
  useEffect((): (() => void) | undefined => {
    if (!loaded) return undefined;
    // What was just read is not a change.
    if (seen.current === null) { seen.current = memory; return undefined; }
    if (seen.current === memory) return undefined;
    seen.current = memory;
    if (portRef.current !== null) unsaved.current = { port: portRef.current, memory };
    return clock.after(SAVE_AFTER_MS, save);
  }, [memory, loaded, save, clock]);
  useEffect((): (() => void) => (): void => { save(); seen.current = null; }, [save, portKey]);

  const setFolder: (folder: KeptFolder | null) => void = useCallback((folder: KeptFolder | null): void => {
    setHeld((h: Held): Held => ({ ...h, memory: { ...h.memory, folder } }));
  }, []);

  const setHome: (home: string) => void = useCallback((home: string): void => {
    setHeld((h: Held): Held => (h.memory.home === home ? h : { ...h, memory: { ...h.memory, home } }));
  }, []);

  return { memory: held.memory, loaded, setHome, area, setArea, dispatch, setFolder };
}

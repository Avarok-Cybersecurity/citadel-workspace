/**
 * An account's desktops, live: which there are and what is on each (lib/desktop/desks.ts), read
 * once from where the account keeps them on this device and written back a moment after each
 * change, all that changed in one write. A page whose desktop is seen for the first time opens it on the launcher.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { DeskMemory, KeptFolder } from '@/lib/desktop/desk-memory';
import type { DesksPort } from '@/lib/desktop/desk-store';
import { desksReducer, memoryOn, type Desks, type DesksAction } from '@/lib/desktop/desks';
import { EMPTY_STRIP, slotOf, type StripDesk } from '@/lib/desktop/strip';
import type { Area, DeskAction } from '@/lib/desktop/window-types';
import { errorLog } from '@/lib/debug-config';
import type { ClockPort } from './desk-ports';

/** One desktop of the strip, as its own parts see it. */
export interface Desk {
  readonly id: string;
  readonly memory: DeskMemory;
  /** Whether what was kept has been read: until then the memory says nothing about this space. */
  readonly loaded: boolean;
  /** The room windows have; null until it has been measured. */
  readonly area: Area | null;
  readonly dispatch: (action: DeskAction) => void;
  readonly setFolder: (folder: KeptFolder | null) => void;
  /** Where the desktop's own files are, once there is such a folder. */
  readonly setHome: (home: string) => void;
}
export interface DesksLive {
  readonly desks: Desks;
  readonly loaded: boolean;
  readonly area: Area | null;
  readonly setArea: (area: Area) => void;
  readonly act: (action: DesksAction) => void;
  readonly desk: (id: string) => Desk;
}
export interface DeskPage { readonly id: string; readonly name: string }

const NOTHING: Desks = { strip: EMPTY_STRIP, on: new Map(), keys: new Map() };
/** How long after the last change the desktops are written: a drag is one write, not hundreds. */
export const SAVE_AFTER_MS: number = 400;

/** `of` is the account's record they belong to: what one holds is never shown, or kept, as another's. */
interface Held { readonly of: string | null; readonly desks: Desks; readonly loaded: boolean }
const untouched = (of: string | null): Held => ({ of, desks: NOTHING, loaded: of === null });

/** What is in `now` and not in `then`, as one write; null when nothing is. */
function changeSince(then: Desks, now: Desks): Parameters<DesksPort['save']>[0] | null {
  const on: Map<string, DeskMemory> = new Map([...now.on].filter(([id, memory]: [string, DeskMemory]): boolean => then.on.get(id) !== memory));
  // A passing desktop that went leaves nothing behind; any other that left the strip stays kept.
  const dropped: string[] = then.strip.desks.filter((d: StripDesk): boolean => d.temporary && slotOf(now.strip, d.id) < 0).map((d: StripDesk): string => d.id);
  dropped.forEach((id: string): void => { on.delete(id); });
  return on.size === 0 && dropped.length === 0 && then.strip === now.strip ? null : { strip: now.strip, on, dropped };
}

export function useDesks(port: DesksPort | null, page: DeskPage, clock: ClockPort): DesksLive {
  const portKey: string | null = port?.key ?? null;
  const [held, setHeld] = useState<Held>(untouched(portKey));
  if (held.of !== portKey) setHeld(untouched(portKey));
  const [area, setAreaState] = useState<Area | null>(null);
  const portRef: MutableRefObject<DesksPort | null> = useRef<DesksPort | null>(port);
  portRef.current = port;
  /** What is on the disk, as far as this page knows. */
  const written: MutableRefObject<Desks> = useRef<Desks>(NOTHING);

  useEffect((): (() => void) | undefined => {
    const from: DesksPort | null = portRef.current;
    if (portKey === null || from === null) return undefined;
    let live: boolean = true;
    const start = (desks: Desks): void => { if (!live) return; written.current = desks; setHeld({ of: portKey, desks, loaded: true }); };
    from.load().then((kept): void => start({ ...kept, keys: new Map() }))
      .catch((error: unknown): void => { errorLog('Desktop', 'the desktops kept on this device could not be read', error); start(NOTHING); });
    return (): void => { live = false; };
  }, [portKey]);

  const areaRef: MutableRefObject<Area | null> = useRef<Area | null>(area);
  const act: (action: DesksAction) => void = useCallback((action: DesksAction): void => {
    const room: Area | null = areaRef.current;
    if (room === null) return;
    setHeld((h: Held): Held => { const desks: Desks = desksReducer(h.desks, action, room); return desks === h.desks ? h : { ...h, desks }; });
  }, []);
  const on: (desk: string, action: DeskAction) => void = useCallback((desk: string, action: DeskAction): void => act({ kind: 'on', desk, action, at: clock.now() }), [act, clock]);

  const setArea: (next: Area) => void = useCallback((next: Area): void => {
    if (areaRef.current !== null && areaRef.current.w === next.w && areaRef.current.h === next.h) return;
    areaRef.current = next;
    setAreaState(next);
  }, []);
  const { desks, loaded } = held;
  const { current } = desks.strip;
  // The one shown is brought within the room there is, now and when another is gone to.
  useEffect((): void => { if (area !== null && current !== null) on(current, { kind: 'fit' }); }, [area, current, on]);

  const { id: pageId, name: pageName } = page;
  useEffect((): void => {
    if (!loaded || area === null) return;
    setHeld((h: Held): Held => {
      const open: Desks = desksReducer(h.desks, { kind: 'opened-from', page: { id: pageId, name: pageName } }, area);
      const first: boolean = open.strip.current === pageId && !open.on.has(pageId);
      return { ...h, desks: first ? desksReducer(open, { kind: 'on', desk: pageId, action: { kind: 'open', app: { kind: 'launcher' }, reuse: true }, at: clock.now() }, area) : open };
    });
  // A name that changes is the page's to say; the strip is opened once per page.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, area === null, pageId, portKey, clock]);

  // Written a moment after the last change, and at once when they go away.
  const latest: MutableRefObject<{ readonly port: DesksPort | null; readonly desks: Desks } | null> = useRef(null);
  const save: () => void = useCallback((): void => {
    const now: { readonly port: DesksPort | null; readonly desks: Desks } | null = latest.current;
    latest.current = null;
    if (now === null || now.port === null) return;
    const change: Parameters<DesksPort['save']>[0] | null = changeSince(written.current, now.desks);
    written.current = now.desks;
    if (change !== null) now.port.save(change).catch((error: unknown): void => errorLog('Desktop', 'the desktops were not kept on this device', error));
  }, []);
  useEffect((): (() => void) | undefined => {
    if (!loaded || desks === written.current) return undefined;
    latest.current = { port: portRef.current, desks };
    return clock.after(SAVE_AFTER_MS, save);
  }, [desks, loaded, save, clock]);
  useEffect((): (() => void) => (): void => save(), [save, portKey]);

  return useMemo((): DesksLive => ({
    desks, loaded, area, setArea, act,
    desk: (id: string): Desk => ({
      id, memory: memoryOn(desks, id), loaded, area,
      dispatch: (action: DeskAction): void => on(id, action),
      setFolder: (folder: KeptFolder | null): void => act({ kind: 'remember', desk: id, change: { folder } }),
      setHome: (home: string): void => { if (memoryOn(desks, id).home !== home) act({ kind: 'remember', desk: id, change: { home } }); },
    }),
  }), [desks, loaded, area, setArea, act, on]);
}

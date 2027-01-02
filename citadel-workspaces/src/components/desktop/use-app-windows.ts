/**
 * The windows of the desktops as what runs in them has them (lib/desktop/app-window), and the apps
 * the person has suspended (lib/desktop/suspended): which boxes stand on the desktop on screen,
 * and what each can do. One hook, so a window that closes and the box it leaves are never told
 * apart by two readers.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type MutableRefObject } from 'react';
import type { AppInstall } from 'citadel-workspace-client-ts';
import { AppWindows, type AppWindow, type WindowDoor, type WindowFace } from '@/lib/desktop/app-window/app-window';
import { frameKey } from '@/lib/desktop/desks';
import { boxesIn, boxesOn, cardOf, copyOf, NOTHING_SUSPENDED, placeKey, type Card, type InstalledNow, type Place, type Suspended, type SuspendedEntry } from '@/lib/desktop/suspended/suspended';
import type { SuspendedApps } from '@/lib/desktop/suspended/suspended-apps';
import type { StripDesk } from '@/lib/desktop/strip';
import type { DeskWindow, WindowApp } from '@/lib/desktop/window-types';
import type { DeskEntry } from './desk-entries';
import type { DeskPorts } from './desk-ports';
import type { DesksLive } from './use-desks';
import type { NoticeBoard } from './use-notice';

export interface SuspendedBox {
  readonly entry: SuspendedEntry;
  /** The app, as it is drawn wherever it is named. */
  readonly app: DeskEntry;
  readonly card: Card;
}
export interface SuspendedShell {
  /** Of the desktop on screen, the newest first. */
  readonly boxes: readonly SuspendedBox[];
  /** The window the last resumed one came back in. */
  readonly back: number | null;
  readonly resume: (entry: SuspendedEntry) => void;
  /** For good. */
  readonly drop: (entry: SuspendedEntry) => void;
  readonly save: (entry: SuspendedEntry) => void;
  readonly install: (entry: SuspendedEntry) => void;
}
export interface AppWindowsLive {
  readonly of: (win: DeskWindow, desk: string) => AppWindow;
  readonly entryOf: (win: DeskWindow, desk: string) => DeskEntry;
  readonly suspended: SuspendedShell;
  /** The boxes of every desktop whose windows are known. */
  readonly everywhere: () => readonly SuspendedBox[];
  /** When a window was first drawn on this page, in wall-clock ms; null before. */
  readonly openedAt: (win: DeskWindow, desk: string) => number | null;
}
interface Asked {
  readonly ports: DeskPorts;
  readonly account: bigint | null;
  readonly live: DesksLive;
  readonly current: string;
  readonly notice: NoticeBoard;
  readonly entryFor: (app: WindowApp) => DeskEntry;
  /** What reaches a desktop's place; null while that is not known. */
  readonly installsOn: (desk: string) => readonly AppInstall[] | null;
}

const NEVER = (): (() => void) => (): void => undefined;
const NOTHING = (): Suspended => NOTHING_SUSPENDED;

export function useAppWindows(asked: Asked): AppWindowsLive {
  const { ports, account, live, current, notice, entryFor, installsOn }: Asked = asked;
  const { desks } = live;
  const now: MutableRefObject<Asked> = useRef<Asked>(asked);
  now.current = asked;
  const apps: SuspendedApps | null = useMemo((): SuspendedApps | null => (account === null ? null : ports.suspendedOf(account)), [ports, account]);
  const windows: AppWindows = useMemo((): AppWindows => {
    const door: WindowDoor = {
      suspended: apps,
      close: (place: Place): void => now.current.live.desk(place.desk).dispatch({ kind: 'close', id: place.id }),
      another: (place: Place): void => {
        const win: DeskWindow | undefined = now.current.live.desk(place.desk).memory.desk.windows.find((w: DeskWindow): boolean => w.id === place.id);
        if (win?.app.kind === 'app') now.current.live.desk(place.desk).dispatch({ kind: 'open', app: { kind: 'app', appId: win.app.appId }, reuse: false });
      },
      say: (text: string): void => now.current.notice.say(text, null),
    };
    return new AppWindows(door, (): number => now.current.ports.clock.now());
  }, [apps]);
  useSyncExternalStore(windows.subscribe, windows.snapshot);
  const suspended: Suspended = useSyncExternalStore<Suspended>(apps?.subscribe ?? NEVER, apps?.snapshot ?? NOTHING);
  const [back, setBack] = useState<number | null>(null);

  const faceOf = (win: DeskWindow, desk: string): WindowFace | null => windows.get(frameKey(desks, { desk, id: win.id }))?.snapshot() ?? null;
  const entryOf = (win: DeskWindow, desk: string): DeskEntry => {
    const entry: DeskEntry = entryFor(win.app);
    const title: string | null = win.app.kind === 'app' && win.app.file === undefined ? faceOf(win, desk)?.title ?? null : null;
    return title === null ? entry : { ...entry, name: title };
  };
  const of = (win: DeskWindow, desk: string): AppWindow => windows.of(frameKey(desks, { desk, id: win.id }), {
    place: { desk, id: win.id }, title: entryOf(win, desk).name, rect: win.rect, mode: win.mode, file: win.app.kind === 'app' ? win.app.file ?? null : null,
  });

  // A window whose app made itself a file is on that file from then on.
  useEffect((): void => {
    for (const [desk, memory] of desks.on) {
      for (const win of memory.desk.windows) {
        const made: string | undefined = faceOf(win, desk)?.made?.path();
        if (made !== undefined && win.app.kind === 'app' && win.app.file === undefined) live.desk(desk).dispatch({ kind: 'on-file', id: win.id, file: made });
      }
    }
  });
  const report = (change: Promise<void> | undefined): void => { change?.catch((): void => notice.say('That could not be changed on this device. Try again.', null)); };
  useEffect((): void => { report(apps?.follow()); });

  const standing: readonly string[] = desks.strip.desks.map((d: StripDesk): string => d.id);
  const open: ReadonlySet<string> = new Set([...desks.on].flatMap(([desk, memory]): string[] => memory.desk.windows.map((w: DeskWindow): string => placeKey({ desk, id: w.id }))));
  const installed = (entry: SuspendedEntry): InstalledNow => {
    const all: readonly AppInstall[] | null = installsOn(standing.includes(entry.place.desk) ? entry.place.desk : current);
    return all === null ? null : { versions: all.filter((i: AppInstall): boolean => i.app_id === entry.appId).map((i: AppInstall): string => i.version) };
  };
  const boxOf = (entry: SuspendedEntry): SuspendedBox => ({ entry, app: { ...entryFor({ kind: 'app', appId: entry.appId }), name: entry.title }, card: cardOf(entry, installed(entry)) });
  const boxes: readonly SuspendedBox[] = live.loaded ? boxesOn(suspended, { current, desks: standing, open }).map(boxOf) : [];
  return {
    of, entryOf,
    everywhere: (): readonly SuspendedBox[] => (live.loaded ? boxesIn(suspended, { desks: standing, open }, [...desks.on.keys()]).map(boxOf) : []),
    openedAt: (win: DeskWindow, desk: string): number | null => windows.openedAt(frameKey(desks, { desk, id: win.id })),
    suspended: {
      boxes, back,
      resume: (entry: SuspendedEntry): void => {
        const id: number = live.desk(current).memory.desk.nextId;
        // Its place is asked to be written before the window is there: what starts in it waits for that.
        report(apps?.put(entry.id, { desk: current, id }));
        live.desk(current).dispatch({ kind: 'open', app: { kind: 'app', appId: entry.appId, ...(entry.file === null ? {} : { file: entry.file }) }, reuse: false, at: { rect: entry.rect, mode: entry.mode } });
        setBack(id);
      },
      drop: (entry: SuspendedEntry): void => report(apps?.drop(entry)),
      save: (entry: SuspendedEntry): void => { const copy: ReturnType<typeof copyOf> = copyOf(entry); if (copy !== null) ports.download(copy.name, copy.bytes); },
      install: (entry: SuspendedEntry): void => ports.openAppStore({ kind: 'link', link: { appId: entry.appId, nodeId: null, version: null, server: null } }),
    },
  };
}

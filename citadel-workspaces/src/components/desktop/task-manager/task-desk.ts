/** What the Task Manager is told of this person's desktops, and what it can have done there: made when its window is drawn, and by nothing else. */
import { cardsOf, nameOfCard, pathElsewhere, type DeskCard } from '@/lib/desktop/desk-cards';
import type { DeskMemory } from '@/lib/desktop/desk-memory';
import { drawnWindows, memoryOn, type Desks, type DrawnWindow } from '@/lib/desktop/desks';
import { deskOf, type StripDesk } from '@/lib/desktop/strip';
import type { Running } from '@/lib/desktop/task-manager/rows';
import type { DeskAction, WindowApp } from '@/lib/desktop/window-types';
import type { DeskEntry } from '../desk-entries';
import type { AppWindowsLive, SuspendedBox, SuspendedShell } from '../use-app-windows';

export interface RunningApp extends Running {
  /** The app, as it is drawn wherever it is named. */
  readonly entry: DeskEntry;
  /** The file of the person's own storage it is open on; null for none. */
  readonly file: string | null;
  /** Brings it in front. */
  readonly show: () => void;
  readonly close: () => void;
  readonly suspend: () => void;
}
export interface TaskDesk extends Pick<SuspendedShell, 'resume' | 'drop' | 'save' | 'install'> {
  readonly account: bigint | null;
  /** The desktop on screen. */
  readonly place: string;
  readonly running: readonly RunningApp[];
  readonly suspended: readonly SuspendedBox[];
}

interface Given {
  readonly account: bigint | null;
  readonly desks: Desks;
  /** The desktops whose windows run. */
  readonly drawn: ReadonlySet<string>;
  readonly current: string;
  readonly nameOf: (desk: StripDesk) => string;
  readonly windows: AppWindowsLive;
  readonly entryFor: (app: WindowApp) => DeskEntry;
  readonly dispatchOn: (desk: string, action: DeskAction) => void;
  readonly goTo: (desk: string) => void;
}

export function taskDeskOf({ account, desks, drawn, current, nameOf, windows, entryFor, dispatchOn, goTo }: Given): TaskDesk {
  const named = (id: string): string => { const d: StripDesk | null = deskOf(desks.strip, id); return d === null ? '' : nameOf(d); };
  const elsewhere = (id: string): string | null => (id === current ? null : named(id));
  const show = (desk: string, action: DeskAction | null): void => { if (desk !== current) goTo(desk); if (action !== null) dispatchOn(desk, action); };
  const inWindows: readonly RunningApp[] = drawnWindows(desks, drawn).flatMap(({ key, desk, win }: DrawnWindow): readonly RunningApp[] => {
    if (win.app.kind !== 'app') return [];
    const entry: DeskEntry = entryFor({ kind: 'app', appId: win.app.appId });
    const title: string = windows.entryOf(win, desk).name;
    return [{
      key: `desktop:${key}`, app: entry.name, open: title === entry.name ? '' : title, elsewhere: elsewhere(desk), openedAt: windows.openedAt(win, desk), suspends: windows.of(win, desk).snapshot().suspends,
      entry, file: win.app.file ?? null, show: (): void => show(desk, { kind: 'focus', id: win.id }), close: (): void => dispatchOn(desk, { kind: 'close', id: win.id }), suspend: (): void => windows.of(win, desk).suspend(),
    }];
  });
  const inCards: readonly RunningApp[] = desks.strip.desks.filter((d: StripDesk): boolean => drawn.has(d.id)).flatMap((d: StripDesk): readonly RunningApp[] => {
    const memory: DeskMemory = memoryOn(desks, d.id);
    return cardsOf(memory.desk).map((c: DeskCard): RunningApp => {
      const entry: DeskEntry = entryFor({ kind: 'app', appId: c.appId });
      const name: string = nameOfCard(c.key);
      return {
        key: `desktop:${d.id}#card-${c.id}`, app: entry.name, open: `${name}, widget`, elsewhere: elsewhere(d.id), openedAt: null, suspends: false,
        entry, file: pathElsewhere(c.key) ?? (memory.home === null ? null : `${memory.home}/${name}`), show: (): void => show(d.id, null), close: (): void => dispatchOn(d.id, { kind: 'uncard', key: c.key }), suspend: (): void => undefined,
      };
    });
  });
  const { resume, drop, save, install }: SuspendedShell = windows.suspended;
  return { account, place: named(current), running: [...inWindows, ...inCards], suspended: windows.everywhere(), resume, drop, save, install };
}

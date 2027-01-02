/**
 * One open window as the desktop and what runs in it share it: what the app calls it, its menus,
 * the new file it asks a name for, and where it stands. The runtime's side writes what the app
 * said (already checked); the desktop draws it and says what the person chose. Nothing of it is
 * sent to anyone.
 */
import type { MenuRole } from '@/lib/citadel-apps/sdk/generated/MenuRole';
import type { MountedFile } from '@/lib/citadel-apps/runtime/mounted-file';
import type { TextHands } from '@/lib/citadel-apps/text/text-store';
import type { BarItem, BarMenu, BarRow } from '../bar/bar-menus';
import type { InWindow } from '../suspended/suspended';
import type { SuspendedApps } from '../suspended/suspended-apps';

export interface NewFile { readonly name: string; readonly extension: string; readonly bytes: Uint8Array }
export interface SavedFile extends MountedFile { readonly path: () => string; readonly onMoved: (told: (from: string, to: string) => void) => () => void }
export interface WindowFace {
  /** What is open in it; null where the app's name, or its file's, says it. */
  readonly title: string | null;
  readonly menus: readonly BarMenu[];
  /** A new file the app saves, until the person named it or said no. */
  readonly asking: NewFile | null;
  /** The file the running app made; the window was opened on none. */
  readonly made: SavedFile | null;
  /** Whether what runs in it can be suspended: it is asked before it is stopped. */
  readonly suspends: boolean;
}
const BLANK: WindowFace = { title: null, menus: [], asking: null, made: null, suspends: false };

/** What the desktop does for a window. */
export interface WindowDoor {
  readonly suspended: SuspendedApps | null;
  readonly close: (place: InWindow['place']) => void;
  /** Another window of what runs in this one, on no file. */
  readonly another: (place: InWindow['place']) => void;
  readonly say: (text: string) => void;
}
export type ChosenRow = Extract<BarItem['do'], { kind: 'app' }>;

const withWrap = (rows: readonly BarRow[], wraps: boolean): readonly BarRow[] => rows.map((r: BarRow): BarRow =>
  (r.kind === 'more' ? { ...r, rows: withWrap(r.rows, wraps) } : r.kind === 'item' && r.do.kind === 'app' && r.do.role === 'wrap' ? { ...r, mark: wraps ? 'tick' : 'none' } : r));

export class AppWindow {
  private now: WindowFace = BLANK;
  private readonly listeners: Set<() => void> = new Set();
  private chosen: ((menu: string, row: string) => void) | null = null;
  private answer: ((file: SavedFile | null) => void) | null = null;
  private hands: TextHands | null = null;
  /** The person closed it to come back to it: it is kept whether or not anything was unsaved. */
  private aside: boolean = false;

  /** `at` is where it stands, set by the desktop each time it is drawn and kept once it is gone. */
  constructor(readonly door: WindowDoor, public at: InWindow) {}

  readonly snapshot = (): WindowFace => this.now;
  readonly subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return (): void => { this.listeners.delete(listener); }; };
  /** Called what the app calls it now, which may not be drawn yet. */
  readonly where = (): InWindow => (this.at.file === null && this.now.title !== null ? { ...this.at, title: this.now.title } : this.at);
  readonly close = (): void => this.door.close(this.at.place);
  readonly suspend = (): void => { if (!this.now.suspends) return; this.aside = true; this.close(); };
  get isAside(): boolean { return this.aside; }

  /** What runs in it takes what is chosen in its menus, until `leave`. */
  enter(chosen: (menu: string, row: string) => void): void { this.chosen = chosen; }
  show(title: string | null, menus: readonly BarMenu[]): void { this.tell({ title, menus }); }
  /** What runs in it can be asked what it leaves. */
  canSuspend(): void { this.tell({ suspends: true }); }
  /** What ran in it is gone, and what it said with it. */
  leave(): void {
    this.chosen = null;
    this.hands = null;
    this.saved(null);
    this.tell(BLANK);
  }

  /** The text field it shows, where the page does what every app calls the same. */
  hold(hands: TextHands | null): void { if (hands !== this.hands) { this.hands = hands; this.tell({}); } }
  get menus(): readonly BarMenu[] {
    const { hands } = this;
    return hands === null ? this.now.menus : this.now.menus.map((m: BarMenu): BarMenu => ({ ...m, rows: withWrap(m.rows, hands.wraps) }));
  }
  choose({ menu, row, role }: ChosenRow): void {
    if (role === 'close') this.close();
    else if (role === 'new') this.door.another(this.at.place);
    else if (role !== null && this.hands !== null) this.hands.run(role satisfies Exclude<MenuRole, 'new' | 'close'>);
    else this.chosen?.(menu, row);
  }

  /** Asks the person for a name; null when they said no, or the window closed first. */
  ask(file: NewFile): Promise<SavedFile | null> {
    this.saved(null);
    return new Promise((resolve: (f: SavedFile | null) => void): void => { this.answer = resolve; this.tell({ asking: file }); });
  }
  saved(file: SavedFile | null): void {
    const { answer } = this;
    this.answer = null;
    if (this.now.asking !== null) this.tell(file === null ? { asking: null } : { asking: null, made: file });
    answer?.(file);
  }

  private tell(part: Partial<WindowFace>): void {
    this.now = { ...this.now, ...part };
    for (const listener of [...this.listeners]) listener();
  }
}

/** The windows of a page's desktops, each made when it is first drawn. */
export class AppWindows {
  private readonly all: Map<string, AppWindow> = new Map();
  private readonly listeners: Set<() => void> = new Set();
  private told: number = 0;

  private readonly since: Map<string, number> = new Map();

  constructor(private readonly door: WindowDoor, private readonly nowMs: () => number) {}

  readonly snapshot = (): number => this.told;
  readonly subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return (): void => { this.listeners.delete(listener); }; };
  get(key: string): AppWindow | null { return this.all.get(key) ?? null; }
  /** When the window under `key` was first drawn here, in wall-clock ms; null before. */
  openedAt(key: string): number | null { return this.since.get(key) ?? null; }
  /** The window drawn under `key`, standing at `at` now. */
  of(key: string, at: InWindow): AppWindow {
    const known: AppWindow | undefined = this.all.get(key);
    if (known !== undefined) { known.at = at; return known; }
    const made: AppWindow = new AppWindow(this.door, at);
    made.subscribe((): void => { this.told += 1; for (const listener of [...this.listeners]) listener(); });
    this.all.set(key, made);
    this.since.set(key, this.nowMs());
    return made;
  }
}

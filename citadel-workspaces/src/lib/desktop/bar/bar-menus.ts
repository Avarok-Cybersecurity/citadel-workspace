/**
 * The menus of a desktop's bar, as data: a menu is its name and its rows, a row is what it says and
 * what it does (`do`), and the desktop draws them (components/desktop/looks/shell/bar) and carries
 * them out. In a window or under the bar, on a phone as a sheet: one list, whatever draws it. What
 * cannot be done just now stays, and says why. Pure.
 */
import type { MenuRole } from '@/lib/citadel-apps/sdk/generated/MenuRole';
import type { GroundDo, MenuRow } from '../desk-actions';
import type { ShareMode } from '../strip';
import { openAbout, openTaskManager, type DeskAction, type DeskWindow } from '../window-types';

export type BarMark = 'none' | 'tick' | 'radio';
export interface BarItem {
  readonly kind: 'item';
  readonly id: string;
  readonly label: string;
  /** The keys that do the same, one cap each, as keyCaps reads them ("Mod", "Alt", "M"). */
  readonly keys: readonly string[];
  readonly mark: BarMark;
  /** Said at the row's end: whose, or what it is now. */
  readonly note: string | null;
  /** Why it cannot be done just now; null when it can. */
  readonly off: string | null;
  readonly do: BarDo;
}
export type BarRow = BarItem | { readonly kind: 'line' } | { readonly kind: 'more'; readonly id: string; readonly label: string; readonly rows: readonly BarRow[] };
export interface BarMenu { readonly id: string; readonly label: string; readonly rows: readonly BarRow[] }

export type BarDo =
  | { readonly kind: 'desk'; readonly action: DeskAction }
  | { readonly kind: 'ground'; readonly what: GroundDo }
  | { readonly kind: 'all-apps' | 'files' | 'store' | 'background' | 'map' | 'screen' | 'to-desktop' }
  | { readonly kind: 'look'; readonly id: string }
  | { readonly kind: 'go'; readonly nodeId: string }
  | { readonly kind: 'share'; readonly as: ShareMode }
  | { readonly kind: 'app-page'; readonly appId: string }
  /** A row of what is in the window: its own to carry out, but for what the page does in its text field. */
  | { readonly kind: 'app'; readonly menu: string; readonly row: string; readonly role: MenuRole | null }
  | { readonly kind: 'close-all'; readonly ids: readonly number[] };

const LINE: BarRow = { kind: 'line' };
type Rest = Partial<Pick<BarItem, 'keys' | 'mark' | 'note' | 'off'>>;
const item = (id: string, label: string, what: BarDo, rest: Rest = {}): BarItem => ({ kind: 'item', id, label, keys: [], mark: 'none', note: null, off: null, ...rest, do: what });

/** Full screen, as the page can give it to this desktop; null where nothing can. */
export type ScreenNow = { readonly on: boolean } | null;
const screenRow = (screen: ScreenNow): readonly BarRow[] => (screen === null ? [] : [LINE, item('screen', screen.on ? 'Leave full screen' : 'Full screen', { kind: 'screen' }, { keys: ['F'] })]);

/** The ground's own rows, as the bar's: what is made in "New" and how the icons stand in "View". */
function fromGround(rows: readonly MenuRow<GroundDo>[], ids: readonly string[]): readonly BarRow[] {
  return ids.flatMap((id: string): readonly BarRow[] => {
    const row: MenuRow<GroundDo> | undefined = rows.find((r: MenuRow<GroundDo>): boolean => r.kind !== 'line' && r.id === id);
    if (row === undefined || row.kind === 'line') return [];
    const of = (r: { id: string; label: string; hint: string | null; off: string | null; do: GroundDo }): BarItem => item(r.id, r.label, { kind: 'ground', what: r.do }, { note: r.off ?? r.hint, off: r.off });
    return row.kind === 'item' ? [of({ ...row, hint: null })] : row.rows.map((r): BarRow => of({ ...r, off: row.off }));
  });
}

export interface DeskAsked {
  /** What the ground can do now; null while it is not drawn. */
  readonly ground: readonly MenuRow<GroundDo>[] | null;
  /** What a desktop can look like: the built-in looks and the person's themes, and the one in use. */
  readonly looks: readonly { readonly id: string; readonly name: string }[];
  readonly look: string;
  /** The spaces above this one, the nearest last. */
  readonly above: readonly { readonly nodeId: string; readonly name: string }[];
  /** null: nobody but the person can see it, whatever they choose. */
  readonly share: ShareMode | null;
}

const WAITING: BarRow = item('waiting', 'Your files are on their way', { kind: 'files' }, { off: 'In a moment' });

/** The menus of the desktop itself: its chip first. */
export function deskMenus({ ground, looks, look, above, share }: DeskAsked): readonly BarMenu[] {
  const made: readonly BarRow[] = ground === null ? [] : fromGround(ground, ['create', 'new-folder']);
  const icons: readonly BarRow[] = ground === null ? [] : fromGround(ground, ['tidy-icons', 'sort-icons']);
  return [
    { id: 'desktop', label: 'Desktop', rows: [
      item('about', 'About this desktop', { kind: 'desk', action: openAbout }),
      item('task-manager', 'Task Manager', { kind: 'desk', action: openTaskManager }),
      ...(share === null ? [item('share', 'Who may see it', { kind: 'share', as: 'off' }, { off: 'This desktop is private', note: 'Only you' })]
        : [item('share', 'Others see which apps are open', { kind: 'share', as: share === 'off' ? 'read' : 'off' }, { mark: share === 'off' ? 'none' : 'tick' })]),
    ] },
    { id: 'new', label: 'New', rows: made.length === 0 ? [WAITING] : made },
    { id: 'view', label: 'View', rows: [
      ...icons, ...(icons.length === 0 ? [] : [LINE]),
      { kind: 'more', id: 'look', label: 'Look', rows: looks.map((l): BarRow => item(`look-${l.id}`, l.name, { kind: 'look', id: l.id }, { mark: l.id === look ? 'radio' : 'none' })) },
      item('background', 'Background…', { kind: 'background' }),
    ] },
    { id: 'go', label: 'Go', rows: [
      ...[...above].reverse().map((step): BarRow => item(`go-${step.nodeId}`, `Up to ${step.name}`, { kind: 'go', nodeId: step.nodeId })),
      ...(above.length === 0 ? [] : [LINE]),
      item('all-apps', 'All apps', { kind: 'all-apps' }), item('files', 'My files', { kind: 'files' }), item('store', 'App Store', { kind: 'store' }),
      LINE,
      item('map', 'Map of places', { kind: 'map' }),
    ] },
  ];
}

/** The chip of the window in front: what it is, and all its windows at once. */
export function appMenu(win: DeskWindow, name: string, windows: readonly DeskWindow[]): BarMenu {
  const { app } = win;
  const same: number[] = windows.filter((w: DeskWindow): boolean => w.app.kind === app.kind && (app.kind !== 'app' || (w.app.kind === 'app' && w.app.appId === app.appId))).map((w: DeskWindow): number => w.id);
  return { id: 'app', label: name, rows: [
    ...(app.kind === 'app' ? [item('about-app', `About ${name}`, { kind: 'app-page', appId: app.appId }), LINE] : []),
    ...(app.kind === 'task-manager' ? [] : [item('task-manager', 'Task Manager', { kind: 'desk', action: openTaskManager })]),
    item('close-all', same.length > 1 ? `Close all ${same.length} of its windows` : 'Close its window', { kind: 'close-all', ids: same }),
  ] };
}

export interface WindowsAsked {
  readonly windows: readonly { readonly win: DeskWindow; readonly name: string }[];
  readonly front: DeskWindow | null;
  readonly screen: ScreenNow;
}
/** The desktop's own menu of windows, at the right of the notch in every state. */
export function windowMenu({ windows, front, screen }: WindowsAsked): BarMenu {
  const off: string | null = front === null ? 'No window is in front' : null;
  const of = (action: (id: number) => DeskAction): BarDo => ({ kind: 'desk', action: action(front?.id ?? -1) });
  const byId: WindowsAsked['windows'] = [...windows].sort((a, b): number => a.win.id - b.win.id);
  return { id: 'window', label: 'Window', rows: [
    item('minimise', 'Minimise', of((id: number): DeskAction => ({ kind: 'minimise', id })), { keys: ['Alt', 'M'], off }),
    item('maximise', front?.mode === 'maximised' ? 'Restore size' : 'Maximise', of((id: number): DeskAction => ({ kind: 'toggle-maximise', id })), { keys: ['Alt', '↑'], off }),
    item('tidy', 'Tidy windows', { kind: 'desk', action: { kind: 'tidy' } }, { off: windows.some((w): boolean => !w.win.minimised) ? null : 'No window is open' }),
    LINE,
    ...byId.map(({ win, name }): BarRow => item(`window-${win.id}`, name, { kind: 'desk', action: { kind: 'focus', id: win.id } }, { mark: win.id === front?.id ? 'tick' : 'none' })),
    item('to-desktop', 'Desktop', { kind: 'to-desktop' }, { mark: front === null ? 'tick' : 'none' }),
    ...screenRow(screen),
  ] };
}

/** Menus put inside another one: each is a row that opens it. */
export const foldedRows = (menus: readonly BarMenu[]): readonly BarRow[] => menus.map((m: BarMenu): BarRow => ({ kind: 'more', id: m.id, label: m.label, rows: m.rows }));
/** The chip with every menu inside it, for a bar with no room beside it. */
export function foldedChip(chip: BarMenu, menus: readonly BarMenu[], after: readonly BarMenu[]): BarMenu {
  return { ...chip, rows: [...foldedRows(menus), ...(menus.length === 0 ? [] : [LINE]), ...chip.rows, ...(after.length === 0 ? [] : [LINE, ...foldedRows(after)])] };
}

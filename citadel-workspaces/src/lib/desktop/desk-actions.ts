/**
 * What can be done on a desktop, listed once, as data: with an icon or a file, with the ground, with
 * a window, and the places to go. Every menu (right click, long press, the menu key, a window's own,
 * Start) draws these lists and every key looks itself up in them, so none can offer what another does
 * not. What is chosen comes back as `do`; carrying it out is the desktop's (components/desktop).
 *
 * What a person may never do here is left out. What cannot be done just now stays, and says why. Pure.
 */
import { SHARED_NAME } from '@/lib/explorer/place-tree';
import type { CreatableFile } from './create-file';
import type { StorageHere } from './desk-files';
import type { GlyphName } from './looks/look-spec';
import type { ShareMode } from './strip';
import { openAbout, openTaskManager, type DeskAction, type DeskTask, type DeskWindow } from './window-types';

/** The places a shell offers besides apps. */
export type DeskPlace = 'files' | 'network' | 'store' | 'all-apps' | 'style' | 'background' | 'close-desktop';
export type KeyMode = 'move' | 'size';
/** The look's own glyphs, and the plain ones every look shares (looks/shell/MenuGlyph.tsx). */
export type MenuGlyphName = GlyphName | 'open' | 'rename' | 'duplicate' | 'delete' | 'create' | 'folder' | 'sort' | 'select' | 'background' | 'tab' | 'about' | 'widget' | 'people';

export interface MenuItem<D> {
  readonly kind: 'item';
  /** Its name in the menu: tests and React find it by this. */
  readonly id: string;
  readonly label: string;
  readonly hint: string | null;
  readonly glyph: MenuGlyphName | null;
  /** The key that does the same, as keyRow is asked for it ("F2", "Mod+D"). */
  readonly key: string | null;
  /** Why it cannot be done just now; null when it can. */
  readonly off: string | null;
  readonly danger: boolean;
  readonly do: D;
}
export type MenuRow<D> =
  | MenuItem<D>
  | { readonly kind: 'line' }
  | { readonly kind: 'more'; readonly id: string; readonly label: string; readonly glyph: MenuGlyphName | null; readonly off: string | null; readonly rows: readonly MenuItem<D>[] };

export type PlaceDo = { readonly kind: 'place'; readonly place: DeskPlace };
export type WindowDo = { readonly kind: 'desk'; readonly action: DeskAction } | { readonly kind: 'keys'; readonly mode: KeyMode } | { readonly kind: 'name-task' };
export type GroundDo =
  | PlaceDo
  | { readonly kind: 'desk'; readonly action: DeskAction }
  | { readonly kind: 'open'; readonly keys: readonly string[] }
  | { readonly kind: 'rename'; readonly key: string }
  | { readonly kind: 'duplicate'; readonly keys: readonly string[] }
  | { readonly kind: 'delete'; readonly keys: readonly string[] }
  | { readonly kind: 'tab'; readonly appId: string }
  | { readonly kind: 'card'; readonly key: string; readonly appId: string }
  | { readonly kind: 'uncard'; readonly key: string }
  | { readonly kind: 'create'; readonly file: CreatableFile }
  | { readonly kind: 'new-folder' }
  | { readonly kind: 'tidy-icons' }
  | { readonly kind: 'sort-icons' }
  | { readonly kind: 'select-all' }
  | { readonly kind: 'share'; readonly as: ShareMode };

/** What stands on the ground: something to open (an app, or the desktop's own), or a file or folder of its folder. */
export interface DeskThing { readonly key: string; readonly kind: 'entry' | 'file' | 'folder'; readonly name: string }

const LINE: { readonly kind: 'line' } = { kind: 'line' };
type Rest = Partial<Pick<MenuItem<unknown>, 'hint' | 'glyph' | 'key' | 'off' | 'danger'>>;
const item = <D,>(id: string, label: string, what: D, rest: Rest = {}): MenuItem<D> => ({ kind: 'item', id, label, hint: null, glyph: null, key: null, off: null, danger: false, ...rest, do: what });
const place = (id: string, at: DeskPlace, label: string, hint: string | null, glyph: MenuGlyphName): MenuItem<PlaceDo> => item(id, label, { kind: 'place', place: at }, { hint, glyph });

export const PLACES: Readonly<Record<DeskPlace, MenuItem<PlaceDo>>> = {
  files: place('files', 'files', 'My files', 'Yours, in this workspace', 'files'),
  network: place('network', 'network', SHARED_NAME, 'Folders you share with someone', 'network'),
  store: place('store', 'store', 'App Store', 'Find more apps', 'store'),
  'all-apps': place('all-apps', 'all-apps', 'All apps', null, 'apps'),
  style: place('style', 'style', 'Desktop style', 'How your desktop looks', 'style'),
  background: place('background', 'background', 'Change the background…', null, 'background'),
  'close-desktop': place('close', 'close-desktop', 'Close the desktop', null, 'close'),
};

export interface IconsAsked {
  /** What is chosen; at least one. */
  readonly things: readonly DeskThing[];
  /** The one app chosen, when this person may make it a tab for everyone. */
  readonly tab: string | null;
  readonly storage: StorageHere;
  /** The one file chosen is a card, or can be one in the app named; null when neither. */
  readonly card: { readonly on: true } | { readonly on: false; readonly appId: string; readonly off: string | null } | null;
}

export function iconRows({ things, tab, storage, card }: IconsAsked): readonly MenuRow<GroundDo>[] {
  const keys: string[] = things.map((t: DeskThing): string => t.key);
  const several: string = things.length > 1 ? ` ${things.length} items` : '';
  const open: MenuItem<GroundDo> = item('open', `Open${several}`, { kind: 'open', keys }, { glyph: 'open', key: 'Enter' });
  if (things.every((t: DeskThing): boolean => t.kind === 'entry')) {
    return tab === null ? [open] : [open, item('tab', 'Add as a tab for everyone', { kind: 'tab', appId: tab }, { glyph: 'tab' })];
  }
  const off: string | null = things.some((t: DeskThing): boolean => t.kind === 'entry') ? 'Only files and folders' : storage.kind === 'off' ? storage.why : null;
  const rename: MenuItem<GroundDo>[] = things.length === 1 ? [item('rename', 'Rename', { kind: 'rename', key: keys[0] }, { glyph: 'rename', key: 'F2', off })] : [];
  const stands: MenuItem<GroundDo>[] = card === null ? []
    : card.on ? [item('uncard', 'Show as an icon', { kind: 'uncard', key: keys[0] }, { glyph: 'widget' })]
    : [item('card', 'Show as a widget', { kind: 'card', key: keys[0], appId: card.appId }, { glyph: 'widget', off: card.off })];
  return [
    open, ...stands, ...rename,
    item('duplicate', 'Duplicate', { kind: 'duplicate', keys }, { glyph: 'duplicate', key: 'Mod+D', off }),
    LINE,
    // There is no bin to take it back from: the desktop asks first.
    item('delete', `Delete${several}…`, { kind: 'delete', keys }, { glyph: 'delete', key: 'Delete', off, danger: true }),
  ];
}

interface GroundAsked { readonly creatable: readonly CreatableFile[]; readonly storage: StorageHere; /** Windows shown. */ readonly windows: number; /** Who may see what is open on it; null on a private desktop, which nobody may. */ readonly share: ShareMode | null }

export function groundRows({ creatable, storage, windows, share }: GroundAsked): readonly MenuRow<GroundDo>[] {
  const off: string | null = storage.kind === 'off' ? storage.why : null;
  const create: MenuRow<GroundDo>[] = creatable.length === 0 ? [] : [{
    kind: 'more', id: 'create', label: 'Create File', glyph: 'create', off,
    rows: creatable.map((file: CreatableFile): MenuItem<GroundDo> => item(`create-${file.appId}-${file.name}`, file.name, { kind: 'create', file }, { hint: file.appName, glyph: 'create' })),
  }];
  const seen: MenuRow<GroundDo>[] = share === null ? [] : [LINE, share === 'off'
    ? item<GroundDo>('share', 'Be seen in the apps you open', { kind: 'share', as: 'read' }, { hint: 'By those who can open this space. You see them too', glyph: 'people' })
    : item<GroundDo>('share', 'Stop being seen here', { kind: 'share', as: 'off' }, { hint: 'Others see which apps you have open here', glyph: 'people' })];
  return [
    ...create,
    item('new-folder', 'New folder', { kind: 'new-folder' }, { glyph: 'folder', off }),
    LINE,
    item('tidy-icons', 'Tidy the icons', { kind: 'tidy-icons' }, { glyph: 'tidy' }),
    item('sort-icons', 'Sort the icons by name', { kind: 'sort-icons' }, { glyph: 'sort' }),
    item('select-all', 'Select all', { kind: 'select-all' }, { glyph: 'select', key: 'Mod+A' }),
    LINE,
    item('tidy', 'Tidy the windows', { kind: 'desk', action: { kind: 'tidy' } }, { glyph: 'tidy', off: windows === 0 ? 'No window is open' : null }),
    PLACES['all-apps'],
    LINE,
    PLACES.background,
    { ...PLACES.style, hint: null },
    ...seen,
    LINE,
    item('task-manager', 'Task Manager', { kind: 'desk', action: openTaskManager }),
    item('about', 'About', { kind: 'desk', action: openAbout }, { glyph: 'about' }),
  ];
}

/** `tasks` is null where the look does not group windows by them, and the rows are left out. */
export function windowRows(win: DeskWindow, tasks: readonly DeskTask[] | null): readonly MenuRow<WindowDo>[] {
  const { id, mode } = win;
  const desk = (name: string, label: string, action: DeskAction): MenuItem<WindowDo> => item(name, label, { kind: 'desk', action });
  const mine: DeskTask | undefined = tasks?.find((t: DeskTask): boolean => t.id === win.task);
  const grouping: MenuRow<WindowDo>[] = tasks === null ? [] : [
    LINE,
    ...tasks.filter((t: DeskTask): boolean => t.id !== win.task).map((t: DeskTask): MenuItem<WindowDo> => desk(`task-${t.id}`, `Put in “${t.name}”`, { kind: 'task', id, to: t.id })),
    desk('new-task', 'Put in a new task', { kind: 'task', id, to: 'new' }),
    ...(mine === undefined ? [] : [desk('leave-task', `Take out of “${mine.name}”`, { kind: 'task', id, to: null }), item<WindowDo>('rename-task', `Rename “${mine.name}”…`, { kind: 'name-task' })]),
  ];
  return [
    item('move', 'Move with the arrow keys', { kind: 'keys', mode: 'move' }),
    item('size', 'Size with the arrow keys', { kind: 'keys', mode: 'size' }),
    LINE,
    desk('left', mode === 'left' ? 'Leave the left half' : 'Fill the left half', { kind: 'snap', id, side: 'left' }),
    desk('right', mode === 'right' ? 'Leave the right half' : 'Fill the right half', { kind: 'snap', id, side: 'right' }),
    desk('maximise', mode === 'maximised' ? 'Restore' : 'Maximise', { kind: 'toggle-maximise', id }),
    desk('minimise', 'Minimise', { kind: 'minimise', id }),
    ...grouping,
    LINE,
    ...(win.app.kind === 'task-manager' ? [] : [desk('task-manager', 'Task Manager', openTaskManager)]),
    desk('close', 'Close', { kind: 'close', id }),
  ];
}

/** What `key` does here: the row that says so, when it can be done. */
export function keyRow<D>(rows: readonly MenuRow<D>[], key: string): MenuItem<D> | null {
  const found: MenuRow<D> | undefined = rows.find((r: MenuRow<D>): boolean => r.kind === 'item' && r.key === key && r.off === null);
  return found?.kind === 'item' ? found : null;
}

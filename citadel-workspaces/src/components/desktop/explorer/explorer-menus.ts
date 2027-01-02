/** The Files window's menus: what its tools, its list's heads and its side do, by name. Pure. */
import { closeRow, LINE, row, type OwnItem, type OwnMenu } from '@/lib/desktop/bar/own-menus';
import type { Order, SortBy } from '@/lib/explorer/entries';
import { placeKey, type ExplorerPlace } from '@/lib/explorer/place';
import type { SideRow, SideSection } from './ExplorerSide';
import type { ExplorerView, FolderTools } from './ExplorerTools';
import type { ExplorerNav } from './use-explorer-nav';

export interface ExplorerNow {
  readonly nav: ExplorerNav;
  readonly up: (() => void) | null;
  /** Null for a list that is not a storage's folder. */
  readonly folder: FolderTools | null;
  /** A file is open in the list's place. */
  readonly reading: boolean;
  /** Null where there is room for the list alone. */
  readonly view: ExplorerView | null;
  readonly onView: (view: ExplorerView) => void;
  readonly order: Order;
  readonly dateName: string;
  readonly onOrder: (by: SortBy) => void;
  readonly grouped: boolean;
  readonly onGrouped: () => void;
  readonly sections: readonly SideSection[];
  readonly onPath: () => void;
  readonly onFind: () => void;
}

const NO_FOLDER: string = 'Open a folder first';
const NOTHING_CHOSEN: string = 'Choose a file first';

export function explorerMenus(x: ExplorerNow): readonly OwnMenu[] {
  const { folder, nav } = x;
  const none = (): void => undefined;
  const list: string | null = x.reading ? 'A file is open' : null;
  const sorts: readonly (readonly [SortBy, string])[] = [['name', 'Name'], ['date', x.dateName], ['size', 'Size'], ['kind', 'Kind']];
  const places: readonly OwnItem[] = x.sections.flatMap((s: SideSection): readonly OwnItem[] => [
    LINE, ...s.rows.map((r: SideRow): OwnItem => row(`to-${placeKey(r.place)}`, r.name, (): void => nav.go(r.place), { mark: samePlace(r.place, nav.place) ? 'radio' : 'none' })),
  ]);
  const step = (id: string, label: string, run: (() => void) | null, key: string): OwnItem => row(id, label, run ?? none, { keys: ['Alt', key], off: run === null ? 'There is none' : null });
  return [
    { id: 'file', label: 'File', rows: [
      row('new-folder', 'New folder', folder?.onNewFolder ?? none, { off: folder === null ? NO_FOLDER : null }),
      row('upload', 'Upload files…', folder?.onUpload ?? none, { off: folder === null ? NO_FOLDER : folder.upload.kind === 'offered' ? null : 'Not in this folder' }),
      row('send', 'Send to someone…', folder?.onSend ?? none, { off: (folder?.onSend ?? null) === null ? NOTHING_CHOSEN : null }),
      LINE, closeRow,
    ] },
    { id: 'view', label: 'View', rows: [
      ...(x.view === null ? [] : [
        row('as-list', 'As a list', (): void => x.onView('list'), { mark: x.view === 'list' ? 'radio' : 'none', off: list }),
        row('as-grid', 'As icons', (): void => x.onView('grid'), { mark: x.view === 'grid' ? 'radio' : 'none', off: list }),
        LINE,
      ]),
      { kind: 'more', id: 'sort', label: 'Sort by', rows: sorts.map(([by, label]): OwnItem => row(`sort-${by}`, label, (): void => x.onOrder(by), { mark: x.order.by === by ? 'radio' : 'none', off: list })) },
      row('group', 'Group by date', x.onGrouped, { mark: x.grouped ? 'tick' : 'none', off: list }),
      LINE,
      row('find', 'Find here', x.onFind, { keys: ['Mod', 'F'], off: list }),
      row('refresh', folder?.refreshLabel ?? 'Refresh', folder?.onRefresh ?? none, { off: folder === null ? NO_FOLDER : null }),
    ] },
    { id: 'go', label: 'Go', rows: [
      step('back', 'Back', nav.back, 'Left'), step('forward', 'Forward', nav.forward, 'Right'), step('up', 'Up', x.up, 'Up'),
      row('path', 'To a path…', x.onPath, { keys: ['Mod', 'L'] }),
      ...places,
    ] },
  ];
}
const samePlace = (a: ExplorerPlace, b: ExplorerPlace): boolean => placeKey(a) === placeKey(b);

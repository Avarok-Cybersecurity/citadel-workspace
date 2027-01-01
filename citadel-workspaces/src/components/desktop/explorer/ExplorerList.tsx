/**
 * What the open place holds, as a list with columns or a grid of tiles, grouped by date where it is
 * sorted by it. Only the lines in view are on the page (rows-layout.ts), however many there are.
 */
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type DragEvent, type MouseEvent, type MutableRefObject, type PointerEvent, type RefObject } from 'react';
import { canModify } from '@/components/file-manager/item-permissions';
import type { VFSItemActions } from '@/components/file-manager/vfs-item-actions';
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu';
import { VFSMenuContent } from '@/components/file-manager/VFSContextMenu';
import type { ExplorerEntry, Order, SortBy } from '@/lib/explorer/entries';
import { dateGroup, dateWords, type DateWords } from '@/lib/explorer/entry-words';
import { layoutRows, scrollToShow, type LayoutLine, type RowsLayout } from '@/lib/explorer/rows-layout';
import { normalizePath, parentPath } from '@/lib/revfs/tree-queries';
import type { RevfsNode } from '@/types/revfs-types';
import { ExplorerRow } from './ExplorerRow';
import type { ExplorerView } from './ExplorerTools';
import type { ExplorerRoom } from './use-explorer-size';
import type { FolderDrops } from './use-folder-drops';
import { useListInput, type ListInput } from './use-list-input';
import { useRowsWindow, type RowsWindow } from './use-rows-window';

/** What can be done to the entries of a storage's folder; the lists above it have none of it. */
export interface FolderWork {
  readonly path: string;
  readonly actions: VFSItemActions;
  readonly hasPasteItems: boolean;
  readonly cut: ReadonlySet<string>;
  readonly pending: ReadonlySet<string>;
  readonly waitsFor: string;
}

export interface ExplorerListProps {
  /** Names the list, and starts it from its top when it changes. */
  title: string;
  placeKey: string;
  entries: readonly ExplorerEntry[];
  /** Said when there are none. */
  empty: string;
  /** What the date column's date is of. */
  dateName: string;
  order: Order;
  onOrder: (by: SortBy) => void;
  grouped: boolean;
  view: ExplorerView;
  room: ExplorerRoom;
  tiles: number;
  /** A finger's screen: rows are tall enough for one. */
  touch: boolean;
  selected: ReadonlySet<string>;
  onSelected: (keys: string[]) => void;
  open: (entry: ExplorerEntry) => boolean;
  folder: FolderWork | null;
  drops: FolderDrops;
  now: number;
  scroller: RefObject<HTMLDivElement>;
}

const HEAD: number = 28;
const HEADING: number = 40;
const lineHeightOf = (view: ExplorerView, room: ExplorerRoom, touch: boolean): number => (view === 'grid' ? 112 : room === 'narrow' ? 56 : touch ? 44 : 32);
const COLUMNS: readonly SortBy[] = ['name', 'date', 'size', 'kind'];

function Head({ order, onOrder, dateName }: Pick<ExplorerListProps, 'order' | 'onOrder' | 'dateName'>): JSX.Element {
  const names: Record<SortBy, string> = { name: 'Name', date: dateName, size: 'Size', kind: 'Kind' };
  return (
    <div role="row" aria-rowindex={1} className="fx-head">
      {COLUMNS.map((by: SortBy): JSX.Element => (
        <div key={by} role="columnheader" className={`fx-${by}`} aria-sort={order.by !== by ? undefined : order.down ? 'descending' : 'ascending'}>
          <button type="button" onClick={(): void => onOrder(by)}><span>{names[by]}</span>{order.by === by && (order.down ? <ChevronDown aria-hidden="true" /> : <ChevronUp aria-hidden="true" />)}</button>
        </div>
      ))}
    </div>
  );
}

export function ExplorerList(props: ExplorerListProps): JSX.Element {
  const { title, placeKey, entries, empty, order, onOrder, grouped, room, tiles, touch, selected, onSelected, open, folder, drops, now, scroller } = props;
  const view: ExplorerView = room === 'narrow' ? 'list' : props.view;
  const headed: boolean = view === 'list' && room !== 'narrow';
  const ids: string = useId();
  const words: DateWords = useMemo((): DateWords => dateWords(undefined), []);
  const [renaming, setRenaming] = useState<string | null>(null);
  // The list takes the keyboard back once the field has gone: taken from it before, the field's blur would rename a second time.
  const renamed: MutableRefObject<boolean> = useRef<boolean>(false);
  useEffect((): void => { if (renamed.current) { renamed.current = false; if (document.activeElement === document.body) scroller.current?.focus(); } });
  const endRename: () => void = useCallback((): void => { renamed.current = true; setRenaming(null); }, []);
  const [menuOn, setMenuOn] = useState<RevfsNode | null>(null);
  const byDate: boolean = grouped && order.by === 'date' && entries.some((e: ExplorerEntry): boolean => e.at !== null);
  const layout: RowsLayout = useMemo((): RowsLayout => layoutRows({
    entries, headingOf: byDate ? (e: ExplorerEntry): string => dateGroup(e.at, now) : null,
    across: view === 'grid' ? tiles : 1, lineHeight: lineHeightOf(view, room, touch), headingHeight: HEADING,
  }), [entries, byDate, now, view, tiles, room, touch]);
  const { seen, onScroll, room: height }: RowsWindow = useRowsWindow(scroller, layout, headed ? HEAD : 0);
  const input: ListInput = useListInput({
    scroller, entries, layout, room: height, selected, onSelected, open,
    keys: folder === null ? null : { currentPath: folder.path, hasPasteItems: folder.hasPasteItems, actions: folder.actions, onRename: setRenaming },
  });

  useEffect((): void => { setRenaming(null); if (scroller.current !== null) scroller.current.scrollTop = 0; }, [placeKey, scroller]);
  // Selected from outside (a link's item, a new name): brought into view, once.
  const { select, entryAt, cursor, pointed } = input;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- only when what is selected from outside changes: a scroll or a new layout must not pull the view back to it
  useEffect((): void => { if (pointed >= 0 && scroller.current !== null) scroller.current.scrollTop = scrollToShow(layout, pointed, scroller.current.scrollTop, height()); }, [pointed]);

  const askMenu: (target: EventTarget) => void = useCallback((target: EventTarget): void => {
    const entry: ExplorerEntry | null = entryAt(target) ?? (target === scroller.current && selected.size === 1 && cursor >= 0 ? entries[cursor] : null);
    setMenuOn(entry?.node ?? null);
  }, [entryAt, scroller, selected, cursor, entries]);
  const onContextMenuCapture = (e: MouseEvent): void => {
    askMenu(e.target);
    const entry: ExplorerEntry | null = entryAt(e.target);
    if (entry !== null) select(entry, { toggle: false, reach: false });
  };
  const folderAt = (e: DragEvent): string | null => { const n: RevfsNode | null | undefined = entryAt(e.target)?.node; return n?.type === 'directory' ? n.path : folder?.path ?? null; };
  const lift = (e: DragEvent): void => {
    const entry: ExplorerEntry | null = entryAt(e.target);
    if (entry === null || entry.node === null) { e.preventDefault(); return; }
    const held: readonly ExplorerEntry[] = selected.has(entry.key) ? entries.filter((x: ExplorerEntry): boolean => selected.has(x.key)) : [entry];
    if (!selected.has(entry.key)) select(entry, { toggle: false, reach: false });
    drops.lift(e, held.flatMap((x: ExplorerEntry): RevfsNode[] => (x.node !== null && canModify(x.node) ? [x.node] : [])));
  };

  const row = (index: number, line: LayoutLine): JSX.Element => {
    const entry: ExplorerEntry = entries[index];
    const node: RevfsNode | null = entry.node;
    return (
      <ExplorerRow
        key={entry.key} entry={entry} index={index} id={`${ids}-${index}`} as={view === 'grid' ? 'tile' : 'row'} top={line.top} height={line.height} shaded={line.shaded}
        selected={selected.has(entry.key)} cursor={index === cursor} only={selected.size === 1 && selected.has(entry.key)} narrow={room === 'narrow'} now={now} words={words} draggable={node !== null && canModify(node)}
        cut={node !== null && folder !== null && folder.cut.has(node.path)} takes={node !== null && node.type === 'directory' && drops.takes === node.path}
        waitsFor={node !== null && folder !== null && folder.pending.has(node.path) ? folder.waitsFor : null}
        renaming={node === null || folder === null || renaming !== node.path ? null : { onName: (name: string): void => { endRename(); void folder.actions.rename(node.path, name); onSelected([normalizePath(`${parentPath(node.path)}/${name}`)]); }, onCancel: endRename }}
      />
    );
  };
  const lines: readonly LayoutLine[] = layout.lines.slice(seen.from, seen.to);
  const drawn: boolean = cursor >= 0 && lines.some((l: LayoutLine): boolean => cursor >= l.from && cursor < l.to);
  const list: JSX.Element = (
    <div
      ref={scroller} role="grid" tabIndex={0} data-desk-focus="true" aria-label={title} aria-multiselectable="true" aria-rowcount={(view === 'grid' ? layout.lines.length : entries.length) + 1}
      aria-activedescendant={drawn ? `${ids}-${cursor}` : undefined} className="fx-scroll" data-view={view} data-takes={folder !== null && drops.takes === folder.path ? true : undefined} data-testid="files-list"
      onScroll={onScroll} {...input.on}
      onPointerDownCapture={(e: PointerEvent): void => { if (e.pointerType === 'touch') askMenu(e.target); }} onContextMenuCapture={onContextMenuCapture}
      onDragStart={lift} onDragOver={(e: DragEvent): void => drops.over(e, folderAt(e))} onDragLeave={(e: DragEvent): void => { if (e.target === e.currentTarget) drops.over(e, null); }}
      onDrop={(e: DragEvent): void => drops.drop(e, folderAt(e))} onDragEnd={drops.end}
    >
      {headed && <Head order={order} onOrder={onOrder} dateName={props.dateName} />}
      {entries.length === 0 && <p className="fx-empty" role="status">{empty}</p>}
      <div className="fx-rows" role="rowgroup" style={{ height: layout.height }}>
        {lines.map((line: LayoutLine): JSX.Element | JSX.Element[] => (line.heading !== null
          ? <div key={`on ${line.heading}`} role="row" className="fx-group" style={{ transform: `translateY(${line.top}px)`, height: line.height }}><span role="gridcell">{line.heading}</span></div>
          : view === 'list' ? row(line.from, line)
            : <div key={`line ${line.from}`} role="row" className="fx-line" style={{ transform: `translateY(${line.top}px)`, height: line.height, gridTemplateColumns: `repeat(${tiles}, minmax(0, 1fr))` }}>{Array.from({ length: line.to - line.from }, (_: unknown, i: number): JSX.Element => row(line.from + i, line))}</div>))}
      </div>
    </div>
  );
  // One element whatever is listed: put inside a menu only for a storage, the list would be made anew, and lose the keyboard, between a folder and a list of people.
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild disabled={folder === null}>{list}</ContextMenuTrigger>
      {folder !== null && <VFSMenuContent node={menuOn} folder={folder.path} actions={folder.actions} hasPasteItems={folder.hasPasteItems} onStartRename={(node: RevfsNode): void => setRenaming(node.path)} />}
    </ContextMenu>
  );
}

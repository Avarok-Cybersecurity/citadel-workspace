/**
 * The file explorer of a desktop's window: places down the side, tools in the title bar, the open
 * place as a list or a grid, and its path along the foot. It is handed what to show and what can
 * be done; where that comes from is ExplorerWindow's.
 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject, type ReactNode, type RefObject } from 'react';
import type { TransfersControl } from '@/components/file-manager/TransfersCount';
import { useMediaQuery } from '@/hooks/use-media-query';
import { found, orderAfter, sorted, type ExplorerEntry, type Order, type SortBy } from '@/lib/explorer/entries';
import { placeKey, type ExplorerPlace, type OpenStorage } from '@/lib/explorer/place';
import { trailOf, type PlaceFolder, type PlaceSources } from '@/lib/explorer/place-tree';
import type { RevfsNode } from '@/types/revfs-types';
import { ExplorerList, type FolderWork } from './ExplorerList';
import { ExplorerPath } from './ExplorerPath';
import { ExplorerSide, type SideSection } from './ExplorerSide';
import { ExplorerTools, type ExplorerView, type FolderTools } from './ExplorerTools';
import type { ExplorerNav } from './use-explorer-nav';
import { useExplorerSize, type ExplorerSize } from './use-explorer-size';
import { useOwnMenus } from '../use-own-menus';
import { explorerMenus } from './explorer-menus';
import { useFolderDrops, type FolderDrops } from './use-folder-drops';
import './explorer.css';

/** A storage's folder, and what can be done in it. */
export interface OpenFolder {
  readonly tree: RevfsNode;
  readonly work: FolderWork;
  readonly tools: Omit<FolderTools, 'onSend'>;
  readonly onMove: (nodes: RevfsNode[], folder: string) => void;
}

export interface ExplorerProps {
  nav: ExplorerNav;
  /** The place the path names: the open one, or the folder of a file that is open in its place. */
  at: ExplorerPlace;
  sources: PlaceSources;
  read: (storage: OpenStorage) => Promise<void>;
  sections: readonly SideSection[];
  entries: readonly ExplorerEntry[];
  empty: string;
  dateName: string;
  folder: OpenFolder | null;
  selected: ReadonlySet<string>;
  onSelected: (keys: string[]) => void;
  /** Opens it; false where nothing can. */
  open: (entry: ExplorerEntry) => boolean;
  search: { readonly text: string; readonly onText: (text: string) => void };
  onOpenSpace: (() => void) | null;
  transfers: TransfersControl | null;
  now: number;
  /** In the list's place: a screen that says why there is none, or a file opened here, named. */
  instead: { readonly shows: ReactNode; readonly file: string | null } | null;
  above: ReactNode;
  beside: (narrow: boolean) => ReactNode;
  below: ReactNode;
}

const NEWEST: Order = { by: 'date', down: true };

export function Explorer({ nav, at, sources, read, sections, entries, empty, dateName, folder, selected, onSelected, open, search, onOpenSpace, transfers, now, instead, above, beside, below }: ExplorerProps): JSX.Element {
  const root: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const scroller: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const searchField: RefObject<HTMLInputElement> = useRef<HTMLInputElement>(null);
  const size: ExplorerSize = useExplorerSize(root);
  const touch: boolean = useMediaQuery('(pointer: coarse)');
  const [order, setOrder] = useState<Order>(NEWEST);
  const [grouped, setGrouped] = useState<boolean>(true);
  const [view, setView] = useState<ExplorerView>('list');
  const [drawer, setDrawer] = useState<boolean>(false);
  const [typing, setTyping] = useState<boolean>(false);
  const drops: FolderDrops = useFolderDrops(folder?.tree ?? null, folder?.onMove ?? nothing, folder?.work.actions.drop ?? nothing);

  const shown: readonly ExplorerEntry[] = useMemo((): ExplorerEntry[] => sorted(found(entries, search.text), order), [entries, search.text, order]);
  const picked: readonly ExplorerEntry[] = useMemo((): ExplorerEntry[] => shown.filter((e: ExplorerEntry): boolean => selected.has(e.key)), [shown, selected]);
  const trail: PlaceFolder[] = useMemo((): PlaceFolder[] => trailOf(at, sources), [at, sources]);
  const opened: string | null = instead?.file ?? null;
  const title: string = opened ?? trail[trail.length - 1]?.name ?? '';
  const nodes: RevfsNode[] = picked.flatMap((e: ExplorerEntry): RevfsNode[] => (e.node === null ? [] : [e.node]));

  const toList: () => void = useCallback((): void => scroller.current?.focus(), []);
  // The list takes the keyboard back once the field or the drawer has gone: moved while it is still there, its blur would close it ahead of what else changes with it.
  const back: MutableRefObject<boolean> = useRef<boolean>(false);
  // In the same step, not after the next frame: a key pressed right then would find nothing.
  useLayoutEffect((): void => { if (back.current) { back.current = false; toList(); } });
  const onTyping: (next: boolean, keep: boolean) => void = useCallback((next: boolean, keep: boolean): void => { back.current = keep; setTyping(next); }, []);
  const closeDrawer = (): void => { back.current = drawer; setDrawer(false); };
  // Grouping is by date, so asking for it sorts by date too.
  const onGrouped = (): void => { if (order.by !== 'date') { setOrder(NEWEST); setGrouped(true); } else setGrouped(!grouped); };
  const up: (() => void) | null = trail.length > 1 ? (): void => nav.go(trail[trail.length - 2].place) : null;
  const onFind = (): void => searchField.current?.focus();
  const tools: FolderTools | null = folder === null ? null : { ...folder.tools, onSend: nodes.length === 0 ? null : (): void => folder.work.actions.share(nodes) };
  const byDate: boolean = grouped && order.by === 'date';
  const onOrder = (by: SortBy): void => setOrder(orderAfter(order, by));
  useOwnMenus(explorerMenus({ nav, up, folder: tools, reading: instead !== null, view: size.room === 'narrow' ? null : view, onView: setView, order, dateName, onOrder, grouped: byDate, onGrouped, sections, onPath: (): void => setTyping(true), onFind }));
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.defaultPrevented || e.nativeEvent.isComposing) return;
    const mod: boolean = e.ctrlKey || e.metaKey;
    const inField: boolean = e.target instanceof HTMLInputElement;
    const act: (() => void) | null = keyAct({ key: e.key, mod, alt: e.altKey, inField }, { nav, path: (): void => setTyping(true), search: onFind, up });
    if (act === null) return;
    e.preventDefault();
    act();
  };

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- the explorer's shortcuts from whichever of its controls has the keyboard: this only hears the key on its way up
    <div ref={root} className="fx" data-room={size.room} data-testid="desk-files" onKeyDown={onKeyDown}>
      <ExplorerSide sections={sections} here={nav.place} onGo={nav.go} drawer={size.room === 'narrow' ? drawer : null} onClose={closeDrawer} />
      <div className="fx-main">
        <ExplorerTools
          nav={nav} title={title} room={size.room} onPlaces={(): void => setDrawer(!drawer)} placesOut={drawer} view={view} onView={setView}
          grouped={byDate} onGrouped={onGrouped} onOpenSpace={onOpenSpace} transfers={transfers}
          folder={tools}
          search={instead !== null ? null : { text: search.text, onText: search.onText, field: searchField, onLeave: toList }}
        />
        {above}
        <div className="fx-middle">
          {instead?.shows ?? (
            <ExplorerList
              title={title} placeKey={placeKey(nav.place)} entries={shown} empty={search.text.trim() === '' ? empty : `Nothing here is called “${search.text.trim()}”.`}
              dateName={dateName} order={order} onOrder={onOrder} grouped={grouped} view={view} room={size.room} tiles={size.tiles} touch={touch}
              selected={selected} onSelected={onSelected} open={open} folder={folder?.work ?? null} drops={drops} now={now} scroller={scroller}
            />
          )}
          {beside(size.room === 'narrow')}
        </div>
        {below}
        <ExplorerPath trail={trail} place={at} picked={opened !== null ? { name: opened, folder: false } : picked.length === 1 ? { name: picked[0].name, folder: picked[0].icon !== 'file' } : null} sources={sources} read={read} onGo={nav.go} typing={typing} onTyping={onTyping} drops={drops} />
      </div>
    </div>
  );
}

const nothing = (): void => {};

interface Pressed { readonly key: string; readonly mod: boolean; readonly alt: boolean; readonly inField: boolean }
interface KeyActs { readonly nav: ExplorerNav; readonly path: () => void; readonly search: () => void; readonly up: (() => void) | null }

/** The explorer's own keys: ⌘L, Ctrl+L or / for the path, ⌘F for the search, Alt with the arrows for Back, Forward and up. */
function keyAct({ key, mod, alt, inField }: Pressed, acts: KeyActs): (() => void) | null {
  if (mod && key.toLowerCase() === 'l') return acts.path;
  if (mod && key.toLowerCase() === 'f') return acts.search;
  if (inField) return null;
  if (key === '/' && !mod && !alt) return acts.path;
  if (alt && key === 'ArrowLeft') return acts.nav.back;
  if (alt && key === 'ArrowRight') return acts.nav.forward;
  if ((alt || mod) && key === 'ArrowUp') return acts.up;
  return null;
}

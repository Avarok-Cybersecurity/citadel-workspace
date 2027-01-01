/**
 * What a place holds, as rows: a storage's files and folders, the people a folder is shared with,
 * the spaces inside a space, and the files opened lately. A row says only what is known: a folder
 * has no size, a person's folder no date. Pure.
 */
import { fileKind } from '@/lib/file-icons/file-families';
import { searchMatcher } from '@/lib/fold-for-search';
import type { MapNode } from '@/lib/desktop/desk-map';
import { fileKey, type RecentFile } from '@/lib/recent-files/recent-file';
import { fileManagerTargetOf } from '@/lib/recent-files/recent-file-location';
import { isLiveDocument } from '@/lib/revfs/file-states';
import type { RevfsNode } from '@/types/revfs-types';
import type { ExplorerPlace } from './place';
import { foldersIn, type PlaceFolder, type PlaceSources } from './place-tree';

export type EntryIcon = 'folder' | 'people' | 'space' | 'file';

export interface ExplorerEntry {
  /** What selection, focus and React know it by: a storage item's own path, or a name no path can be. */
  readonly key: string;
  readonly name: string;
  readonly icon: EntryIcon;
  readonly kind: string;
  /** When it last changed (or, in Recents, was opened); null where that is not known. */
  readonly at: number | null;
  /** Bytes; null for whatever has no size of its own. */
  readonly size: number | null;
  /** A short word about it, after its name. */
  readonly note: string | null;
  /** The storage item behind it, which the file manager's actions act on; null for the lists. */
  readonly node: RevfsNode | null;
  /** Where opening it leads; null for a storage item, which its own rules open. */
  readonly leads: ExplorerPlace | null;
}

export function entryOfNode(node: RevfsNode): ExplorerEntry {
  const folder: boolean = node.type === 'directory';
  const live: boolean = isLiveDocument(node);
  return {
    key: node.path, name: node.name, icon: folder ? 'folder' : 'file', kind: folder ? 'Folder' : live ? 'Live document' : fileKind(node.name),
    at: node.updatedAt > 0 ? node.updatedAt : null, size: folder || live ? null : node.fileMetadata?.fileSize ?? null,
    note: null, node, leads: null,
  };
}

/** The people's folders, each with a word on whether that person can be reached now. */
export function peopleEntries(src: PlaceSources, reach: (cid: bigint) => string | null): ExplorerEntry[] {
  return (foldersIn({ kind: 'people' }, src) ?? []).flatMap(({ name, place }: PlaceFolder): ExplorerEntry[] => (
    place.kind !== 'storage' || place.target.storage.kind !== 'peer' ? [] : [{ key: `person:${place.target.storage.cid.toString()}`, name, icon: 'people', kind: 'Shared folder', at: null, size: null, note: reach(place.target.storage.cid), node: null, leads: place }]
  ));
}

export function spaceEntries(id: string, src: PlaceSources): ExplorerEntry[] {
  return (foldersIn({ kind: 'space', id }, src) ?? []).flatMap(({ name, place }: PlaceFolder): ExplorerEntry[] => {
    const node: MapNode | null = place.kind === 'space' ? src.space(place.id) : null;
    return node === null ? [] : [{ key: `space:${node.id}`, name, icon: 'space', kind: node.kind, at: null, size: null, note: null, node: null, leads: place }];
  });
}

export function recentEntries(files: readonly RecentFile[]): ExplorerEntry[] {
  return files.map((f: RecentFile): ExplorerEntry => ({
    key: `recent:${fileKey(f)}`, name: f.name, icon: 'file', kind: fileKind(f.name), at: f.openedAt, size: null,
    note: f.target.kind === 'server' ? null : `with ${f.peerName ?? 'a contact'}`, node: null, leads: { kind: 'storage', target: fileManagerTargetOf(f) },
  }));
}

export type SortBy = 'name' | 'date' | 'size' | 'kind';
export interface Order { readonly by: SortBy; readonly down: boolean }

/** Pressing a column's head: it turns round the order it has, and otherwise starts the way that column is read. */
export function orderAfter(now: Order, by: SortBy): Order {
  return now.by === by ? { by, down: !now.down } : { by, down: by === 'date' || by === 'size' };
}

const names: Intl.Collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const byName = (a: ExplorerEntry, b: ExplorerEntry): number => names.compare(a.name, b.name) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

/** Unknown last, whichever way round. */
function known(a: number | null, b: number | null, down: boolean): number {
  if (a === null || b === null) return (a === null ? 1 : 0) - (b === null ? 1 : 0);
  return down ? b - a : a - b;
}

/** By date, folders stand among the files; otherwise they come first. Equals are in name order either way. */
export function sorted(entries: readonly ExplorerEntry[], { by, down }: Order): ExplorerEntry[] {
  const turn: number = down ? -1 : 1;
  return [...entries].sort((a: ExplorerEntry, b: ExplorerEntry): number => {
    if (by === 'date') return known(a.at, b.at, down) || byName(a, b);
    if ((a.icon === 'file') !== (b.icon === 'file')) return a.icon === 'file' ? 1 : -1;
    if (by === 'size') return known(a.size, b.size, down) || byName(a, b);
    return (by === 'kind' ? turn * names.compare(a.kind, b.kind) : turn * byName(a, b)) || byName(a, b);
  });
}

export function found(entries: readonly ExplorerEntry[], text: string): readonly ExplorerEntry[] {
  if (text.trim() === '') return entries;
  const matches: (name: string) => boolean = searchMatcher(text.trim());
  return entries.filter((e: ExplorerEntry): boolean => matches(e.name));
}

/**
 * Where the file explorer can be: a folder of a storage, or one of the three lists that lead to
 * folders (the files opened lately, the people this person shares a folder with, and a space of the
 * organisation). A storage's folder is a `FileManagerTarget`, the thing a file manager link names,
 * so a link and the explorer never disagree about what a folder's address is. Pure.
 */
import {
  fileManagerHref, parseFileManagerLocation, recentlyOpenedHref, resolveStorage,
  type FileManagerLocation, type FileManagerTarget, type StorageRef,
} from '@/lib/file-manager-location';

export type OpenStorage = FileManagerTarget['storage'];

export type ExplorerPlace =
  | { readonly kind: 'storage'; readonly target: FileManagerTarget }
  | { readonly kind: 'recents' }
  | { readonly kind: 'people' }
  | { readonly kind: 'space'; readonly id: string };

export const folderPlace = (storage: OpenStorage, path: string): ExplorerPlace => ({ kind: 'storage', target: { storage, path, item: null, via: null } });
export const MY_FILES: ExplorerPlace = folderPlace({ kind: 'server' }, '/');

export function sameStorage(a: OpenStorage, b: OpenStorage): boolean {
  return a.kind === 'server' ? b.kind === 'server' : b.kind === 'peer' && a.cid === b.cid;
}

/** The same folder or list. An item a link points at inside a folder is not another place. */
export function samePlace(a: ExplorerPlace, b: ExplorerPlace): boolean {
  if (a.kind === 'storage') return b.kind === 'storage' && a.target.path === b.target.path && sameStorage(a.target.storage, b.target.storage);
  return a.kind === 'space' ? b.kind === 'space' && a.id === b.id : a.kind === b.kind;
}

/** One string per place, for a React key or a map key in memory; never kept. */
export function placeKey(place: ExplorerPlace): string {
  if (place.kind === 'storage') return `${place.target.storage.kind === 'peer' ? place.target.storage.cid.toString() : 'server'}:${place.target.path}`;
  return place.kind === 'space' ? `space:${place.id}` : place.kind;
}

/** The query of a workspace href. */
const queryOf = (href: string): string => { const at: number = href.indexOf('?'); return at < 0 ? '' : href.slice(at); };

/** The place a file manager address names for this viewer; null when its storage cannot be read. */
export function placeOfHref(href: string, me: bigint | null): ExplorerPlace | null {
  const location: FileManagerLocation = parseFileManagerLocation(new URLSearchParams(queryOf(href)));
  if (location.recent) return { kind: 'recents' };
  const storage: StorageRef = resolveStorage(location, me);
  return storage.kind === 'invalid' ? null : { kind: 'storage', target: { storage, path: location.path, item: location.item, via: null } };
}

/** The query the file manager reads for a place; null for a list that has none, which it is not asked to show. */
export function searchOfPlace(place: ExplorerPlace): string | null {
  if (place.kind === 'storage') return queryOf(fileManagerHref('', place.target));
  return place.kind === 'recents' ? queryOf(recentlyOpenedHref('')) : null;
}

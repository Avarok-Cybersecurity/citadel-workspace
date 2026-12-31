/**
 * A path as a person types it, `/My files/Plans/`, and what it means. One formatter writes it and
 * one parser reads it, over the one place tree. A file manager link pasted in its place is read by
 * the link's own parser (lib/file-manager-location.ts), and a path without a root (`/Plans`) is one
 * in the storage that is open, as in the file manager's address bar. Pure.
 */
import { findNode, normalizePath } from '@/lib/revfs/tree-queries';
import type { RevfsNode } from '@/types/revfs-types';
import { namedIn } from './name-match';
import { folderPlace, placeOfHref, type ExplorerPlace, type OpenStorage } from './place';
import { foldersIn, rootsOf, trailOf, type PlaceFolder, type PlacePerson, type PlaceSources } from './place-tree';

export type TypedPlace =
  | { readonly kind: 'place'; readonly place: ExplorerPlace }
  | { readonly kind: 'refused'; readonly why: string }
  /** The answer needs a storage that has not been read yet. */
  | { readonly kind: 'unread'; readonly storage: OpenStorage };

export interface Completion { readonly name: string; readonly path: string; /** How much of the name was typed. */ readonly typed: number }

const NO_LINK: string = 'That link leads to files you cannot open here.';

/** A slash or a backslash inside a name is written behind a backslash, so it does not end the name. */
const written = (name: string): string => name.replace(/[\\/]/g, '\\$&');

export function formatPath(trail: readonly PlaceFolder[]): string {
  return `/${trail.map((f: PlaceFolder): string => `${written(f.name)}/`).join('')}`;
}

/** The names in a typed path; an empty last one means the path ends in a slash. */
export function namesTyped(text: string): string[] {
  const names: string[] = [''];
  const t: string = text.trimStart().replace(/^\//, '');
  for (let i: number = 0; i < t.length; i += 1) {
    if (t[i] === '\\' && (t[i + 1] === '/' || t[i + 1] === '\\')) { names[names.length - 1] += t[i + 1]; i += 1; }
    else if (t[i] === '/') names.push('');
    else names[names.length - 1] += t[i];
  }
  return names;
}

const isLink = (text: string): boolean => /[?&](peer_id|list|section)=/.test(text);

function fromLink(text: string, src: PlaceSources): TypedPlace {
  const place: ExplorerPlace | null = placeOfHref(text, src.me);
  if (place === null || place.kind !== 'storage') return place === null ? { kind: 'refused', why: NO_LINK } : { kind: 'place', place };
  const { storage, path }: { storage: OpenStorage; path: string } = place.target;
  if (storage.kind === 'peer' && !src.people.some((p: PlacePerson): boolean => p.cid === storage.cid)) return { kind: 'refused', why: NO_LINK };
  const tree: RevfsNode | null = src.tree(storage);
  if (tree === null) return { kind: 'unread', storage };
  if (findNode(tree, path) === null) return { kind: 'refused', why: `That link leads to “${normalizePath(path)}”, which is not there any more.` };
  return { kind: 'place', place };
}

/** Where typing starts from: the roots, and after them the folders of the storage that is open. */
function startsFrom(from: ExplorerPlace, src: PlaceSources): PlaceFolder[] {
  const own: PlaceFolder[] = from.kind === 'storage' ? foldersIn(folderPlace(from.target.storage, '/'), src) ?? [] : [];
  return [...rootsOf(src), ...own];
}

function fileNamed(name: string, place: ExplorerPlace, src: PlaceSources): RevfsNode | null {
  if (place.kind !== 'storage') return null;
  const tree: RevfsNode | null = src.tree(place.target.storage);
  const folder: RevfsNode | null = tree === null ? null : findNode(tree, place.target.path);
  return namedIn((folder?.children ?? []).filter((n: RevfsNode): boolean => n.type === 'file'), name);
}

export function resolveTyped(text: string, from: ExplorerPlace, src: PlaceSources): TypedPlace {
  if (isLink(text)) return fromLink(text.trim(), src);
  const names: string[] = namesTyped(text.trimEnd()).filter((n: string): boolean => n !== '');
  if (names.length === 0) return { kind: 'place', place: from.kind === 'storage' ? folderPlace(from.target.storage, '/') : rootsOf(src)[0].place };
  let at: PlaceFolder | null = null;
  for (const name of names) {
    const inside: PlaceFolder[] | null = at === null ? startsFrom(from, src) : foldersIn(at.place, src);
    if (inside === null) return at !== null && at.place.kind === 'storage' ? { kind: 'unread', storage: at.place.target.storage } : { kind: 'refused', why: `“${name}” cannot be opened.` };
    const next: PlaceFolder | null = namedIn(inside, name);
    if (next === null) {
      const parent: ExplorerPlace = at === null ? (from.kind === 'storage' ? folderPlace(from.target.storage, '/') : from) : at.place;
      if (fileNamed(name, parent, src) !== null) return { kind: 'refused', why: `“${name}” is a file, not a folder.` };
      return { kind: 'refused', why: `There is no folder called “${name}”${at === null ? '' : ` in ${at.name}`}.` };
    }
    at = next;
  }
  if (at === null) throw new Error('a typed path with names led nowhere');
  if (at.place.kind === 'storage' && src.tree(at.place.target.storage) === null) return { kind: 'unread', storage: at.place.target.storage };
  return { kind: 'place', place: at.place };
}

/** How many completions are offered. */
export const COMPLETIONS: number = 6;

/** The folders the last name typed could become, best first. Nothing while the folder is unread or not there. */
export function completionsOf(text: string, from: ExplorerPlace, src: PlaceSources): Completion[] {
  if (isLink(text)) return [];
  const names: string[] = namesTyped(text);
  const last: string = names[names.length - 1];
  const before: string[] = names.slice(0, -1).filter((n: string): boolean => n !== '');
  let inside: PlaceFolder[] | null = startsFrom(from, src);
  for (const name of before) {
    const next: PlaceFolder | null = inside === null ? null : namedIn(inside, name);
    if (next === null) return [];
    inside = foldersIn(next.place, src);
  }
  const folded: string = last.toLowerCase();
  return (inside ?? []).filter((f: PlaceFolder): boolean => f.name.toLowerCase().startsWith(folded)).slice(0, COMPLETIONS)
    .map((f: PlaceFolder): Completion => ({ name: f.name, path: formatPath(trailOf(f.place, src)), typed: last.length }));
}

/** The storage whose folders the text already leads into but which has not been read: what completing needs. */
export function unreadBehind(text: string, from: ExplorerPlace, src: PlaceSources): OpenStorage | null {
  const parent: string = text.slice(0, text.lastIndexOf('/') + 1);
  if (parent === '' || parent === '/' || isLink(text)) return null;
  const at: TypedPlace = resolveTyped(parent, from, src);
  return at.kind === 'unread' ? at.storage : null;
}

/**
 * One tree of every place the explorer can show: the person's own files, the folder they share
 * with each other person, and the organisation's spaces. It is built from what the page already
 * holds -- the storages it has read, the contacts, and the spaces this person may see (no other is
 * in the page's tree) -- so nothing is offered here that could not be opened. Pure.
 */
import type { MapNode } from '@/lib/desktop/desk-map';
import { pathTo, type MapStep } from '@/lib/desktop/desk-map';
import { findNode, parentPath } from '@/lib/revfs/tree-queries';
import type { RevfsNode } from '@/types/revfs-types';
import { MY_FILES, folderPlace, type ExplorerPlace, type OpenStorage } from './place';

export interface PlacePerson { readonly cid: bigint; readonly name: string }

export interface PlaceSources {
  /** This person's own CID; null before they are known. */
  readonly me: bigint | null;
  readonly people: readonly PlacePerson[];
  /** The workspace itself, at the top of the organisation; null where the page has no tree. */
  readonly workspace: string | null;
  readonly space: (id: string) => MapNode | null;
  /** A storage's files; null while they have not been read. */
  readonly tree: (storage: OpenStorage) => RevfsNode | null;
}

export interface PlaceFolder { readonly name: string; readonly place: ExplorerPlace }

export const MY_FILES_NAME: string = 'My files';
export const SHARED_NAME: string = 'Shared';
export const RECENTS_NAME: string = 'Recents';

/** Two siblings of one name could not both be typed: the second is "Ada (2)". */
export function distinct<T extends PlaceFolder>(folders: readonly T[]): T[] {
  const seen: Map<string, number> = new Map();
  return folders.map((f: T): T => {
    const n: number = (seen.get(f.name.toLowerCase()) ?? 0) + 1;
    seen.set(f.name.toLowerCase(), n);
    return n === 1 ? f : { ...f, name: `${f.name} (${n})` };
  });
}

export function rootsOf(src: PlaceSources): PlaceFolder[] {
  const workspace: MapNode | null = src.workspace === null ? null : src.space(src.workspace);
  return distinct([
    { name: MY_FILES_NAME, place: MY_FILES },
    { name: SHARED_NAME, place: { kind: 'people' } },
    ...(workspace === null ? [] : [{ name: workspace.name, place: { kind: 'space', id: workspace.id } as const }]),
  ]);
}

/** The folders inside a place; null while its storage has not been read, or when it is not there. */
export function foldersIn(place: ExplorerPlace, src: PlaceSources): PlaceFolder[] | null {
  if (place.kind === 'recents') return [];
  if (place.kind === 'people') return distinct(src.people.map((p: PlacePerson): PlaceFolder => ({ name: p.name, place: folderPlace({ kind: 'peer', cid: p.cid }, '/') })));
  if (place.kind === 'space') {
    const at: MapNode | null = src.space(place.id);
    if (at === null) return null;
    return distinct(at.children.flatMap((id: string): PlaceFolder[] => { const child: MapNode | null = src.space(id); return child === null ? [] : [{ name: child.name, place: { kind: 'space', id } }]; }));
  }
  const { storage, path }: { storage: OpenStorage; path: string } = place.target;
  const tree: RevfsNode | null = src.tree(storage);
  const folder: RevfsNode | null = tree === null ? null : findNode(tree, path);
  if (folder === null || folder.type !== 'directory') return null;
  return (folder.children ?? []).filter((n: RevfsNode): boolean => n.type === 'directory').map((n: RevfsNode): PlaceFolder => ({ name: n.name, place: folderPlace(storage, n.path) }));
}

function storageTrail(storage: OpenStorage, path: string, src: PlaceSources): PlaceFolder[] {
  const top: PlaceFolder[] = [];
  const roots: PlaceFolder[] = rootsOf(src);
  if (storage.kind === 'server') top.push(roots[0]);
  else {
    const people: PlaceFolder = roots[1];
    const person: PlaceFolder | undefined = foldersIn({ kind: 'people' }, src)?.find((f: PlaceFolder): boolean => f.place.kind === 'storage' && f.place.target.storage.kind === 'peer' && f.place.target.storage.cid === storage.cid);
    top.push(people, person ?? { name: 'Someone else', place: folderPlace(storage, '/') });
  }
  const below: PlaceFolder[] = [];
  for (let at: string = path; at !== '/'; at = parentPath(at)) below.unshift({ name: at.slice(at.lastIndexOf('/') + 1), place: folderPlace(storage, at) });
  return [...top, ...below];
}

/** The way to a place, outermost first and the place itself last: the path along the window's foot. */
export function trailOf(place: ExplorerPlace, src: PlaceSources): PlaceFolder[] {
  if (place.kind === 'recents') return [{ name: RECENTS_NAME, place }];
  if (place.kind === 'people') return [rootsOf(src)[1]];
  if (place.kind === 'storage') return storageTrail(place.target.storage, place.target.path, src);
  const steps: MapStep[] = pathTo(place.id, src.space);
  return steps.map((step: MapStep, i: number): PlaceFolder => {
    const siblings: PlaceFolder[] = i === 0 ? rootsOf(src) : foldersIn({ kind: 'space', id: steps[i - 1].nodeId }, src) ?? [];
    const named: PlaceFolder | undefined = siblings.find((f: PlaceFolder): boolean => f.place.kind === 'space' && f.place.id === step.nodeId);
    return named ?? { name: step.name, place: { kind: 'space', id: step.nodeId } };
  });
}

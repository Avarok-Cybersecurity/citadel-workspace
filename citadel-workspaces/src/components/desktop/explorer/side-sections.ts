/**
 * What stands down the explorer's side: the lists, the person's own folders that are there, and the
 * organisation from the workspace down to the space this desktop is on, with what is inside it. Pure.
 */
import { folderPlace, MY_FILES, placeKey, type ExplorerPlace } from '@/lib/explorer/place';
import { foldersIn, MY_FILES_NAME, RECENTS_NAME, SHARED_NAME, trailOf, type PlaceFolder, type PlaceSources } from '@/lib/explorer/place-tree';
import { DOCUMENTS_DIR, RECEIVED_FILES_DIR, SENT_FILES_DIR } from '@/types/revfs-types';
import type { SideIcon, SideRow, SideSection } from './ExplorerSide';

/** The person's folders the app itself fills, in the order a person looks for them. */
const FAVOURITES: readonly { readonly path: string; readonly icon: SideIcon }[] = [{ path: DOCUMENTS_DIR, icon: 'documents' }, { path: RECEIVED_FILES_DIR, icon: 'received' }, { path: SENT_FILES_DIR, icon: 'sent' }];
/** Spaces listed inside the desktop's own; the rest are one step away, in the list. */
const INSIDE: number = 12;

export function sideSections(src: PlaceSources, spaceId: string): SideSection[] {
  const own: ReadonlyMap<string, PlaceFolder> = new Map((foldersIn(MY_FILES, src) ?? []).map((f: PlaceFolder): [string, PlaceFolder] => [placeKey(f.place), f]));
  const favourites: SideRow[] = FAVOURITES.flatMap(({ path, icon }): SideRow[] => { const f: PlaceFolder | undefined = own.get(placeKey(folderPlace({ kind: 'server' }, path))); return f === undefined ? [] : [{ ...f, icon }]; });
  const here: ExplorerPlace = { kind: 'space', id: spaceId };
  const spaces: PlaceFolder[] = [...trailOf(here, src), ...(foldersIn(here, src) ?? []).slice(0, INSIDE)];
  return [
    { heading: null, rows: [{ name: RECENTS_NAME, place: { kind: 'recents' }, icon: 'recents' }, { name: SHARED_NAME, place: { kind: 'people' }, icon: 'people' }] },
    { heading: 'Favourites', rows: [{ name: MY_FILES_NAME, place: MY_FILES, icon: 'mine' }, ...favourites] },
    ...(spaces.length === 0 ? [] : [{ heading: 'Places', rows: spaces.map((f: PlaceFolder): SideRow => ({ ...f, icon: 'space' })) }]),
  ];
}

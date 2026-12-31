/**
 * The file explorer in a window, with an address of its own (explorer/use-explorer-nav.ts) so that
 * browsing here moves nothing else.
 */
import { useCallback, useEffect } from 'react';
import { WindowAddressProvider } from '@/components/file-manager/file-manager-address';
import type { KeptFolder } from '@/lib/desktop/desk-memory';
import { MY_FILES, folderPlace, type ExplorerPlace } from '@/lib/explorer/place';
import type { FileManagerTarget } from '@/lib/file-manager-location';
import type { FilesDesk } from './desk-ports';
import { ExplorerWindow } from './explorer/ExplorerWindow';
import { useExplorerNav, type ExplorerNav } from './explorer/use-explorer-nav';

/** Somewhere the desktop asks the browser to go: a recent file, or the network from the menu. `n` tells one asking from the next. */
export interface FilesAsk { readonly n: number; readonly to: { readonly kind: 'network' } | { readonly kind: 'target'; readonly target: FileManagerTarget } }

interface FilesWindowProps {
  account: bigint | null;
  /** The space whose desktop this window is on. */
  spaceId: string;
  /** The folder this window was left in; null opens the person's own files. */
  folder: KeptFolder | null;
  onFolder: (folder: KeptFolder | null) => void;
  ask: FilesAsk | null;
  onAsked: () => void;
  /** What this window asks of the desktop it is on. */
  desk: FilesDesk;
}

/** Only a storage's folder is kept; a list is somewhere to pass through. */
const keptOf = (place: ExplorerPlace): KeptFolder | null => (place.kind === 'storage' ? { storage: place.target.storage, path: place.target.path } : null);

export function FilesWindow({ account, spaceId, folder, onFolder, ask, onAsked, desk }: FilesWindowProps): JSX.Element {
  const onPlace: (place: ExplorerPlace) => void = useCallback((place: ExplorerPlace): void => onFolder(keptOf(place)), [onFolder]);
  const nav: ExplorerNav = useExplorerNav(folder === null ? MY_FILES : folderPlace(folder.storage, folder.path), account, onPlace);
  const asked: number | null = ask?.n ?? null;
  useEffect((): void => {
    if (ask === null) return;
    nav.go(ask.to.kind === 'network' ? { kind: 'people' } : { kind: 'storage', target: ask.to.target });
    onAsked();
    // Keyed on the asking, not on what is asked: asking for the same place twice goes there twice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);
  return <WindowAddressProvider address={nav.address}><ExplorerWindow account={account} spaceId={spaceId} nav={nav} desk={desk} /></WindowAddressProvider>;
}

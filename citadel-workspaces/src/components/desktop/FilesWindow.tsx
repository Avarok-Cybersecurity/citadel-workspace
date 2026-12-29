/**
 * The file browser in a window: the existing file manager, with an address of its own
 * (file-manager-address.ts) so that browsing here moves nothing else, and its places beside it.
 * Not a copy: the same component the Files page shows.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FileManagerContent } from '@/components/file-manager/FileManagerContent';
import { WindowAddressProvider, searchOf, useFileManagerAddress, type FileManagerAddress } from '@/components/file-manager/file-manager-address';
import { storagePeersFrom, type StoragePeer } from '@/components/file-manager/storage-peers';
import { useRegisteredPeers } from '@/hooks/use-registered-peers';
import { fileManagerHref, parseFileManagerLocation, resolveStorage, type FileManagerLocation, type FileManagerTarget, type StorageRef } from '@/lib/file-manager-location';
import type { KeptFolder } from '@/lib/desktop/desk-memory';
import { FilesSidebar, type FilesHere } from './FilesSidebar';
import { NetworkPlaces } from './NetworkPlaces';

/** Somewhere the desktop asks the browser to go: a recent file, or the network from the menu. `n` tells one asking from the next. */
export interface FilesAsk { readonly n: number; readonly to: { readonly kind: 'network' } | { readonly kind: 'target'; readonly target: FileManagerTarget } }

interface FilesWindowProps {
  account: bigint | null;
  /** The folder this window was left in; null opens the person's own files. */
  folder: KeptFolder | null;
  onFolder: (folder: KeptFolder | null) => void;
  ask: FilesAsk | null;
}

const hrefOf = (target: FileManagerTarget): string => fileManagerHref('', target);
const topOf = (storage: FileManagerTarget['storage']): FileManagerTarget => ({ storage, path: '/', item: null, via: null });

function keptOf(search: string): KeptFolder | null {
  const location: FileManagerLocation = parseFileManagerLocation(new URLSearchParams(search));
  return location.recent || location.storage.kind === 'invalid' ? null : { storage: location.storage, path: location.path };
}

function Places({ account, ask }: { account: bigint | null; ask: FilesAsk | null }): JSX.Element {
  const address: FileManagerAddress = useFileManagerAddress();
  const { registeredPeers, isLoading } = useRegisteredPeers();
  const peers: StoragePeer[] = useMemo((): StoragePeer[] => storagePeersFrom(registeredPeers).filter((p: StoragePeer): boolean => p.cid !== account), [registeredPeers, account]);
  const [network, setNetwork] = useState<boolean>(false);
  const go: (href: string) => void = address.go;
  const asked: number | null = ask?.n ?? null;
  useEffect((): void => {
    if (ask === null) return;
    setNetwork(ask.to.kind === 'network');
    if (ask.to.kind === 'target') go(hrefOf(ask.to.target));
    // Keyed on the asking, not on what is asked: asking for the same place twice goes there twice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);
  const storage: StorageRef = useMemo((): StorageRef => resolveStorage(parseFileManagerLocation(new URLSearchParams(address.search)), account), [address.search, account]);
  const here: FilesHere = network ? { kind: 'network' } : storage.kind === 'peer' ? { kind: 'peer', cid: storage.cid } : { kind: 'mine' };
  const onGo = (to: FilesHere): void => {
    setNetwork(to.kind === 'network');
    if (to.kind === 'mine') go(hrefOf(topOf({ kind: 'server' })));
    if (to.kind === 'peer') go(hrefOf(topOf({ kind: 'peer', cid: to.cid })));
  };
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col md:flex-row" data-testid="desk-files">
      <FilesSidebar here={here} peers={peers} onGo={onGo} />
      {network
        ? <NetworkPlaces peers={peers} loading={isLoading} onOpen={(cid: bigint): void => onGo({ kind: 'peer', cid })} />
        : <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"><FileManagerContent /></div>}
    </div>
  );
}

export function FilesWindow({ account, folder, onFolder, ask }: FilesWindowProps): JSX.Element {
  // Read once: afterwards the window's own address says where it is.
  const [initialSearch] = useState<string>((): string => (folder === null ? '' : searchOf(hrefOf({ storage: folder.storage, path: folder.path, item: null, via: null }))));
  const onMove: (search: string) => void = useCallback((search: string): void => onFolder(keptOf(search)), [onFolder]);
  return <WindowAddressProvider initialSearch={initialSearch} onMove={onMove}><Places account={account} ask={ask} /></WindowAddressProvider>;
}

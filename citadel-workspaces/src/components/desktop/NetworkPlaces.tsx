/**
 * The network, opened: the folder this person shares with each other member, named for that
 * person. Both of them see the same files in it. (Whether a file in it also has a copy kept in
 * the other person's storage is the file's own state, which the file list shows.)
 */
import { Network, Users } from 'lucide-react';
import type { StoragePeer } from '@/components/file-manager/storage-peers';
import { sharedWith } from './FilesSidebar';

interface NetworkPlacesProps {
  peers: readonly StoragePeer[];
  /** The member list is still being read. */
  loading: boolean;
  onOpen: (cid: bigint) => void;
}

const reach = (peer: StoragePeer): string => (peer.isConnected === true ? 'Connected' : peer.isOnline === true ? 'Online' : 'Not connected');

export function NetworkPlaces({ peers, loading, onOpen }: NetworkPlacesProps): JSX.Element {
  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-[16px]" data-testid="files-network">
      <h2 className="mb-[2px] flex items-center gap-[8px] text-[15px] font-semibold"><Network aria-hidden className="h-[18px] w-[18px]" />Network</h2>
      <p className="mb-[14px] text-[13px] text-muted-foreground">Folders you share with one other person. You both see the same files.</p>
      {loading && <p role="status" className="text-[13px] text-muted-foreground">Looking for people…</p>}
      {!loading && peers.length === 0 && <p className="text-[13px] text-muted-foreground" data-testid="files-network-empty">You share a folder with nobody yet. Add a contact, and the folder you share with them shows up here.</p>}
      <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-[8px] p-0">
        {peers.map((peer: StoragePeer): JSX.Element => (
          <li key={peer.cid.toString()}>
            <button type="button" onClick={(): void => onOpen(peer.cid)} title={sharedWith(peer)} data-testid="files-network-peer" className="flex min-h-[56px] w-full items-center gap-[10px] rounded-lg border border-border bg-card px-[12px] text-left hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <span aria-hidden="true" className="desk-glyph h-[34px] w-[34px]"><Users className="h-[18px] w-[18px]" /></span>
              <span className="flex min-w-0 flex-col"><span className="truncate text-[13.5px] font-semibold">{sharedWith(peer)}</span><span className="truncate text-[12px] text-muted-foreground">{reach(peer)}</span></span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

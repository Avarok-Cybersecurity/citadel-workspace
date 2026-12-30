/**
 * The file browser's places, down its left side (along its top on a phone): the person's own
 * files, and the network, which holds the folder they share with each other member. Both people
 * see a shared folder the same way, so each is named for the other person: "Shared with Ada".
 *
 * A phone's row has only the two places; the Network page lists the people. Folders of the
 * person's own computer are never offered here.
 */
import { HardDrive, Network, Users, type LucideIcon } from 'lucide-react';
import type { StoragePeer } from '@/components/file-manager/storage-peers';
import { useIsMobile } from '@/hooks/use-mobile';

/** Where the browser is: the person's own files, the network's overview, or the folder shared with one member. */
export type FilesHere = { readonly kind: 'mine' } | { readonly kind: 'network' } | { readonly kind: 'peer'; readonly cid: bigint };

/** What a shared folder is called, wherever it is named. */
export const sharedWith = (peer: StoragePeer): string => `Shared with ${peer.displayName}`;

interface FilesSidebarProps {
  here: FilesHere;
  peers: readonly StoragePeer[];
  onGo: (to: FilesHere) => void;
}

const ROW: string = 'flex min-h-[44px] flex-none items-center gap-[9px] rounded-md px-[10px] text-left text-[13.5px] md:w-full hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-primary/15 aria-[current=page]:font-semibold';

function Go({ icon: Icon, label, current, onClick, nested, testId }: { icon: LucideIcon; label: string; current: boolean; onClick: () => void; nested: boolean; testId: string }): JSX.Element {
  return (
    <button type="button" className={`${ROW} ${nested ? 'max-md:hidden md:pl-[30px]' : ''}`} aria-current={current ? 'page' : undefined} onClick={onClick} title={label} data-testid={testId}>
      <Icon aria-hidden className="h-[17px] w-[17px] shrink-0 text-muted-foreground" /><span className="min-w-0 truncate">{label}</span>
    </button>
  );
}

export function FilesSidebar({ here, peers, onGo }: FilesSidebarProps): JSX.Element {
  // A phone's row has no rows for the shared folders, so the one that is open is under Network there.
  const underNetwork: boolean = useIsMobile() && here.kind === 'peer';
  return (
    <nav aria-label="Places" data-testid="files-places" className="flex flex-none gap-[2px] border-b border-border bg-muted/50 p-[6px] md:w-[216px] md:flex-col md:overflow-y-auto md:border-b-0 md:border-r md:p-[8px]">
      <Go icon={HardDrive} label="My files" current={here.kind === 'mine'} onClick={(): void => onGo({ kind: 'mine' })} nested={false} testId="files-place-mine" />
      {/* On a phone a shared folder is under Network, so Network is where it says the person is. */}
      <Go icon={Network} label="Network" current={here.kind === 'network' || underNetwork} onClick={(): void => onGo({ kind: 'network' })} nested={false} testId="files-place-network" />
      {peers.map((peer: StoragePeer): JSX.Element => (
        <Go key={peer.cid.toString()} icon={Users} label={sharedWith(peer)} current={here.kind === 'peer' && here.cid === peer.cid} onClick={(): void => onGo({ kind: 'peer', cid: peer.cid })} nested testId="files-place-peer" />
      ))}
    </nav>
  );
}

/**
 * The file manager's top bar: what is shown (a segmented Recent / P2P / Server
 * switch, with the peer inside P2P), a filter for the open folder, the transfers
 * button and New. Recent comes first: it is where a person goes back to work.
 */
import { ArrowUpDown, ChevronDown, FolderPlus, History, Plus, Server, Share2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type { StorageRef } from '@/lib/file-manager-location';
import type { OpenableStorage } from './useFileManagerPlace';
import type { StoragePeer } from './storage-peers';
import { FolderFilter } from './FolderFilter';
import { StoragePeerMenuItems } from './StoragePeerMenu';
import { TransfersCount, transfersLabel, type TransfersControl } from './TransfersCount';
import type { UploadAvailability } from './upload-refusal';

export interface FileManagerTopBarProps {
  storage: StorageRef;
  peers: readonly StoragePeer[];
  peersLoading: boolean;
  /** The open peer's name, or null when no peer storage is open. */
  peerName: string | null;
  onOpenStorage: (storage: OpenableStorage) => void;
  /** Recently opened is shown instead of a storage. */
  recent: boolean;
  onOpenRecent: () => void;
  /** Null while there is no folder on screen to filter or add to. */
  folder: {
    filterText: string;
    onFilterChange: (text: string) => void;
    onNewFolder: () => void;
    onUpload: () => void;
    /** Offered, disabled with why (this folder), or absent with why (the storage takes no files). */
    upload: UploadAvailability;
  } | null;
  transfers: TransfersControl;
  /** A document open here brings the page's title with it; otherwise the page is Files. */
  documentOpen: boolean;
}

// 30px for a mouse; under a finger each segment is a 44px target (px: the root font is 14px).
const SEGMENT: string = 'inline-flex h-[30px] coarse:h-[44px] coarse:min-w-[44px] coarse:justify-center items-center gap-[6px] rounded-[5px] px-[10px] text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const ON: string = 'bg-primary text-primary-foreground';
const OFF: string = 'text-muted-foreground hover:bg-surface hover:text-foreground';

function StorageSwitch({ storage, peers, peersLoading, peerName, onOpenStorage, recent, onOpenRecent }: Omit<FileManagerTopBarProps, 'folder' | 'transfers' | 'documentOpen'>): JSX.Element {
  const isServer: boolean = !recent && storage.kind === 'server';
  const isP2P: boolean = !recent && storage.kind !== 'server';
  const selected: bigint | null = storage.kind === 'peer' ? storage.cid : null;
  const choose = (cid: bigint): void => onOpenStorage({ kind: 'peer', cid });
  const pickerLabel: string = peerName === null ? 'Choose a peer' : `Peer: ${peerName}. Choose another`;
  const menu: JSX.Element = <StoragePeerMenuItems peers={peers} loading={peersLoading} selected={selected} onChoose={choose} />;
  // On a phone the P2P segment is the peer picker (it opens the same menu), and the path under it
  // starts with the peer's name; a second button for both took a row of its own.
  return (
    <div className="flex min-w-0 items-center gap-[8px]">
      <div className="inline-flex shrink-0 items-center gap-[4px] rounded-[7px] border border-border bg-background p-[2px]" role="group" aria-label="Show">
        <button type="button" className={cn(SEGMENT, recent ? ON : OFF)} aria-pressed={recent} aria-label="Recently opened" onClick={onOpenRecent} data-testid="storage-recent">
          <History className="h-[14px] w-[14px]" aria-hidden="true" />Recent
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className={cn(SEGMENT, isP2P ? ON : OFF)} aria-pressed={isP2P} aria-label="P2P Storage, end-to-end encrypted" data-testid="storage-p2p">
              <Share2 className="h-[14px] w-[14px]" aria-hidden="true" />P2P<span className="hidden [@container(min-width:640px)]:inline">Storage</span>
              <span className={cn('rounded-[3px] border px-[4px] text-xs font-semibold', isP2P ? 'border-primary-foreground/60' : 'border-transparent bg-surface', 'hidden md:[@container(min-width:640px)]:inline')}>E2E</span>
              <ChevronDown className="h-[13px] w-[13px] shrink-0 md:hidden" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-[280px]">{menu}</DropdownMenuContent>
        </DropdownMenu>
        <button type="button" className={cn(SEGMENT, isServer ? ON : OFF)} aria-pressed={isServer} aria-label="Server storage" onClick={() => onOpenStorage({ kind: 'server' })} data-testid="storage-server">
          <Server className="h-[14px] w-[14px]" aria-hidden="true" />Server<span className="hidden [@container(min-width:640px)]:inline">Storage</span>
        </button>
      </div>
      {isP2P && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="h-[32px] min-w-0 max-w-[200px] gap-[6px] px-[10px] text-sm max-md:hidden" aria-label={pickerLabel} data-testid="storage-peer-picker">
              <span className="truncate">{peerName ?? 'Choose a peer'}</span>
              <ChevronDown className="h-[14px] w-[14px] shrink-0" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-[280px]">{menu}</DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

export function FileManagerTopBar(props: FileManagerTopBarProps): JSX.Element {
  const { folder, transfers } = props;
  // Measured by its own width: beside the sidebar a tablet's bar is as narrow as a phone's, and the peer's name went first.
  return (
    <div className="flex flex-wrap items-center gap-x-[12px] [container-type:inline-size] gap-y-[8px] border-b border-border bg-card px-[16px] py-[10px] max-md:flex-nowrap max-md:gap-x-[8px] max-md:border-b-0 max-md:px-[8px] max-md:pb-0 max-md:pt-[8px]">
      {!props.documentOpen && <h1 className="sr-only">Files</h1>}
      <StorageSwitch storage={props.storage} peers={props.peers} peersLoading={props.peersLoading} peerName={props.peerName} onOpenStorage={props.onOpenStorage} recent={props.recent} onOpenRecent={props.onOpenRecent} />
      {folder && (
        <FolderFilter text={folder.filterText} onChange={folder.onFilterChange} className="max-md:hidden md:ml-auto md:w-[280px] lg:w-[340px]" />
      )}
      <div className="ml-auto flex items-center gap-[8px] md:ml-0">
        {/* On a phone the folder's own menu has it, where there is a folder (FileManagerPhoneBar). */}
        <Button
          variant="outline" size="icon" className={cn('relative h-[32px] w-[32px]', folder && 'max-md:hidden')} onClick={transfers.onToggle}
          aria-expanded={transfers.open} aria-controls="vfs-transfers"
          aria-label={transfersLabel(transfers.active)} data-testid="vfs-transfers-button"
        >
          <ArrowUpDown className="h-[15px] w-[15px]" aria-hidden="true" />
          <TransfersCount active={transfers.active} className="-right-[6px] -top-[6px]" />
        </Button>
        {folder && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" className="h-[32px] gap-[6px] px-[12px] text-sm" data-testid="vfs-new"><Plus className="h-[15px] w-[15px]" aria-hidden="true" /><span className="max-[374px]:sr-only">New</span></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={folder.onNewFolder} className="cursor-pointer" data-testid="vfs-new-folder"><FolderPlus className="mr-2 h-4 w-4" aria-hidden="true" />New folder</DropdownMenuItem>
              {folder.upload.kind !== 'absent' && (
                <DropdownMenuItem onSelect={folder.onUpload} disabled={folder.upload.kind === 'disabled'} className="cursor-pointer" data-testid="vfs-new-upload">
                  <Upload className="mr-2 h-4 w-4" aria-hidden="true" />Upload files
                </DropdownMenuItem>
              )}
              {folder.upload.kind !== 'offered' && <p data-testid="vfs-upload-unavailable" className="max-w-[240px] px-2 py-1.5 text-xs text-muted-foreground">{folder.upload.reason}</p>}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  );
}

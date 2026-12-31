/**
 * The explorer's tools, in its window's title bar: Back and Forward, the folder's name, what can be
 * made here, how the list is drawn, Send, and the search of the open folder.
 */
import { ArrowDownUp, ArrowUpRight, PanelLeft } from '@/components/desktop/desktop-icons';
import { CalendarDays, ChevronLeft, ChevronRight, FileUp, FolderPlus, LayoutGrid, List, Plus, RefreshCw, Search, Send, type LucideIcon } from 'lucide-react';
import type { KeyboardEvent, RefObject } from 'react';
import { TransfersCount, transfersLabel, type TransfersControl } from '@/components/file-manager/TransfersCount';
import type { UploadAvailability } from '@/components/file-manager/upload-refusal';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { WRITING_ASSISTANT_OPT_OUT } from '@/lib/writing-assistants';
import { TitlebarTools } from '../titlebar-tools';
import type { ExplorerNav } from './use-explorer-nav';
import type { ExplorerRoom } from './use-explorer-size';

export type ExplorerView = 'list' | 'grid';

/** What can be done in the open folder of a storage. */
export interface FolderTools {
  readonly upload: UploadAvailability;
  readonly onUpload: () => void;
  readonly onNewFolder: () => void;
  readonly onRefresh: () => void;
  readonly refreshLabel: string;
  /** Sends the selection; null while nothing is selected. */
  readonly onSend: (() => void) | null;
}

export interface ExplorerToolsProps {
  nav: ExplorerNav;
  title: string;
  room: ExplorerRoom;
  onPlaces: () => void;
  placesOut: boolean;
  view: ExplorerView;
  onView: (view: ExplorerView) => void;
  grouped: boolean;
  onGrouped: () => void;
  /** Null for a list that is not a storage's folder. */
  folder: FolderTools | null;
  /** Leads to the space being looked at; null for anything else. */
  onOpenSpace: (() => void) | null;
  /** Null while nothing is on its way. */
  transfers: TransfersControl | null;
  /** Null while a file is open in the folder's place. */
  search: { readonly text: string; readonly onText: (text: string) => void; readonly field: RefObject<HTMLInputElement>; readonly onLeave: () => void } | null;
}

function Tool({ icon: Icon, label, onPress, pressed }: { icon: LucideIcon; label: string; onPress: (() => void) | null; pressed?: boolean }): JSX.Element {
  return <button type="button" className="fx-tool" aria-label={label} title={label} aria-pressed={pressed} disabled={onPress === null} onClick={onPress ?? undefined}><Icon aria-hidden="true" /></button>;
}

function NewMenu({ folder }: { folder: FolderTools }): JSX.Element {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild><button type="button" className="fx-tool" aria-label="New" title="New"><Plus aria-hidden="true" /></button></DropdownMenuTrigger>
      <DropdownMenuContent align="start" collisionPadding={8}>
        <DropdownMenuItem className="min-h-[36px] coarse:min-h-[44px]" onSelect={folder.onNewFolder}><FolderPlus className="mr-2 h-4 w-4" aria-hidden="true" />New folder</DropdownMenuItem>
        <DropdownMenuItem className="min-h-[36px] coarse:min-h-[44px]" onSelect={folder.onUpload} disabled={folder.upload.kind !== 'offered'}>
          <FileUp className="mr-2 h-4 w-4 flex-none" aria-hidden="true" />
          <span className="max-w-[260px]">Upload files{folder.upload.kind !== 'offered' && <span className="block text-xs">{folder.upload.reason}</span>}</span>
        </DropdownMenuItem>
        <DropdownMenuItem className="min-h-[36px] coarse:min-h-[44px]" onSelect={folder.onRefresh}><RefreshCw className="mr-2 h-4 w-4" aria-hidden="true" />{folder.refreshLabel}</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ExplorerTools({ nav, title, room, onPlaces, placesOut, view, onView, grouped, onGrouped, folder, onOpenSpace, transfers, search }: ExplorerToolsProps): JSX.Element {
  const narrow: boolean = room === 'narrow';
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (search === null || e.nativeEvent.isComposing || (e.key !== 'Escape' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape' && search.text !== '') search.onText(''); else search.onLeave();
  };
  return (
    <TitlebarTools className="fx-tools" room={room}>
      {narrow && <button type="button" className="fx-tool" aria-label="Places" title="Places" aria-expanded={placesOut} onClick={onPlaces}><PanelLeft aria-hidden="true" /></button>}
      <Tool icon={ChevronLeft} label="Back" onPress={nav.back} />
      {!narrow && <Tool icon={ChevronRight} label="Forward" onPress={nav.forward} />}
      <h2 className="fx-title" title={title} data-testid="files-title">{title}</h2>
      {folder !== null && <NewMenu folder={folder} />}
      {onOpenSpace !== null && <Tool icon={ArrowUpRight} label={`Go to ${title}`} onPress={onOpenSpace} />}
      {transfers !== null && (
        <button type="button" className="fx-tool relative" aria-label={transfersLabel(transfers.active)} title={transfersLabel(transfers.active)} aria-expanded={transfers.open} onClick={transfers.onToggle}>
          <ArrowDownUp aria-hidden="true" /><TransfersCount active={transfers.active} className="right-0 top-0" />
        </button>
      )}
      {search !== null && !narrow && (
        <>
          {room === 'wide' && <Tool icon={CalendarDays} label="Group by date" pressed={grouped} onPress={onGrouped} />}
          <div className="fx-seg" role="group" aria-label="View">
            <Tool icon={List} label="List" pressed={view === 'list'} onPress={(): void => onView('list')} />
            <Tool icon={LayoutGrid} label="Grid" pressed={view === 'grid'} onPress={(): void => onView('grid')} />
          </div>
          {room === 'wide' && folder !== null && <Tool icon={Send} label="Send to someone" onPress={folder.onSend} />}
        </>
      )}
      {search !== null && (
        <label className="fx-field fx-search">
          <Search aria-hidden="true" />
          <input {...WRITING_ASSISTANT_OPT_OUT} ref={search.field} type="text" value={search.text} placeholder="Search" aria-label={`Search ${title}`} autoComplete="off" spellCheck={false} onChange={(e): void => search.onText(e.target.value)} onKeyDown={onSearchKey} data-testid="files-search" />
        </label>
      )}
    </TitlebarTools>
  );
}

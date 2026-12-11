/**
 * The address bar on a phone: where you are, a filter you open when you want it, and everything else
 * about the folder in one menu.
 *
 * Every control the wide bars carry is here. They stood in five rows, 300px, before the first file.
 * The filter opens its own row and stays while it holds text, so a narrowed folder never looks like a
 * whole one; the transfers under way are counted on the menu's button, where they can be seen.
 */
import { useRef, useState, type RefObject } from 'react';
import { ArrowUpDown, ChevronLeft, ChevronUp, LayoutGrid, List, MoreHorizontal, RefreshCw, Search, type LucideIcon } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { AddressField } from './AddressField';
import { FolderFilter } from './FolderFilter';
import { TransfersCount, transfersLabel, type TransfersControl } from './TransfersCount';
import { SortItems } from './SortItems';
import type { FileManagerAddressBarProps } from './FileManagerAddressBar';

export interface FileManagerPhoneBarProps extends FileManagerAddressBarProps {
  filter: { text: string; onChange: (text: string) => void } | null;
  transfers: TransfersControl;
}

const ICON_BUTTON: string = 'relative inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-[10px] text-foreground hover:bg-foreground/5 data-[state=open]:bg-foreground/10 aria-expanded:bg-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function Row({ icon: Icon, words, testId, disabled = false, onSelect }: { icon: LucideIcon; words: string; testId?: string; disabled?: boolean; onSelect: () => void }): JSX.Element {
  return (
    <DropdownMenuItem className="cursor-pointer gap-[10px]" disabled={disabled} onSelect={onSelect} data-testid={testId}>
      <Icon className="h-[16px] w-[16px]" aria-hidden="true" />{words}
    </DropdownMenuItem>
  );
}

export function FileManagerPhoneBar(props: FileManagerPhoneBarProps): JSX.Element {
  const { tree, path, storageName, onOpenFolder, back, up, countLabel, view, onViewChange, onRefresh, refreshLabel, filter, transfers } = props;
  const [filtering, setFiltering] = useState<boolean>(false);
  const field: RefObject<HTMLInputElement> = useRef<HTMLInputElement>(null);
  const filterShown: boolean = filter !== null && (filtering || filter.text !== '');
  const toggleFilter = (): void => {
    // Closing it lets go of what it held: a filter nobody can see must not hide files.
    if (filterShown) filter?.onChange('');
    setFiltering(!filterShown);
    if (!filterShown) setTimeout((): void => field.current?.focus(), 0);
  };
  return (
    <div className="flex flex-col gap-[6px] border-b border-border bg-card px-[8px] py-[6px]" data-testid="vfs-address-bar">
      <div className="flex min-w-0 items-center gap-[4px]">
        {back !== null && (
          <button type="button" className={ICON_BUTTON} onClick={back} aria-label="Back" data-testid="vfs-back"><ChevronLeft className="h-[18px] w-[18px]" aria-hidden="true" /></button>
        )}
        <AddressField tree={tree} path={path} storageName={storageName} onOpenFolder={onOpenFolder} />
        {filter !== null && (
          <button type="button" className={ICON_BUTTON} onClick={toggleFilter} aria-expanded={filterShown} aria-label={filterShown ? 'Close the filter' : 'Filter this folder'} data-testid="vfs-filter-toggle">
            <Search className="h-[18px] w-[18px]" aria-hidden="true" />
          </button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" className={ICON_BUTTON} aria-label={transfers.active > 0 ? `Folder options. ${transfersLabel(transfers.active)}` : 'Folder options'} data-testid="vfs-more">
              <MoreHorizontal className="h-[18px] w-[18px]" aria-hidden="true" />
              <TransfersCount active={transfers.active} className="right-[2px] top-[2px]" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[220px]">
            {countLabel !== null && <DropdownMenuLabel className="text-xs font-normal text-muted-foreground" data-testid="vfs-folder-count">{countLabel}</DropdownMenuLabel>}
            <Row icon={ChevronUp} words="Up one folder" testId="vfs-up" disabled={up === null} onSelect={() => up?.()} />
            <Row icon={RefreshCw} words={refreshLabel} testId="vfs-refresh" onSelect={() => onRefresh()} />
            <Row icon={ArrowUpDown} words={transfersLabel(transfers.active)} testId="vfs-transfers-button" onSelect={() => transfers.onToggle()} />
            <DropdownMenuSeparator />
            <SortItems {...props} words={(name: string): string => `Sort by ${name.toLowerCase()}`} />
            <DropdownMenuSeparator />
            {view === 'list'
              ? <Row icon={LayoutGrid} words="Show as a grid" onSelect={() => onViewChange('grid')} />
              : <Row icon={List} words="Show as a list" onSelect={() => onViewChange('list')} />}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {filter !== null && filterShown && <FolderFilter ref={field} text={filter.text} onChange={filter.onChange} className="w-full" />}
    </div>
  );
}

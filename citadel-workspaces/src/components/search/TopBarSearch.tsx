/**
 * The top bar's search: a field-shaped button in the middle of the bar on a desktop, a 44px button
 * on a phone, and Ctrl or ⌘ K from anywhere. It finds spaces, people, files on this device and
 * actions (lib/search/find-everything); messages are not searched yet, and nothing here says they are.
 */
import { useEffect, useState } from 'react';
import { Search as SearchIcon } from 'lucide-react';
import { FilePreviewDialog } from '@/components/layout/sidebar/FilePreviewDialog';
import { useBrowserSavedFileIO, type SavedFileIO } from '@/lib/received-files/saved-file-io';
import { SearchDialog } from './SearchDialog';
import { useSearch, type Search } from './use-search';

/** ⌘ on Apple's keyboards, Ctrl elsewhere: what the hint says, and either opens it. */
const APPLE: boolean = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

export function TopBarSearch(): JSX.Element {
  const [open, setOpen] = useState<boolean>(false);
  const search: Search = useSearch();
  const io: SavedFileIO = useBrowserSavedFileIO();

  useEffect((): (() => void) => {
    const onKey = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((was: boolean): boolean => !was);
      }
    };
    window.addEventListener('keydown', onKey);
    return (): void => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <>
      <button
        type="button" aria-label="Search" aria-keyshortcuts="Control+K Meta+K" data-testid="top-bar-search" onClick={(): void => setOpen(true)}
        className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center gap-2 rounded-md text-foreground/80 hover:bg-primary-accent/15 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-9 md:coarse:h-[44px] md:w-full md:justify-start md:border md:border-border md:bg-foreground/5 md:px-3 md:text-sm md:text-muted-foreground"
      >
        <SearchIcon className="h-5 w-5 shrink-0 md:h-4 md:w-4" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-left max-md:hidden">Search or jump to</span>
        <kbd className="rounded border border-border px-1.5 text-xs font-medium max-md:hidden" aria-hidden="true">{APPLE ? '⌘K' : 'Ctrl K'}</kbd>
      </button>
      <SearchDialog open={open} onOpenChange={setOpen} find={search.find} onPick={search.pick} />
      <FilePreviewDialog file={search.file} isOpen={search.file !== null} onClose={search.closeFile} failure={null} io={io} />
    </>
  );
}

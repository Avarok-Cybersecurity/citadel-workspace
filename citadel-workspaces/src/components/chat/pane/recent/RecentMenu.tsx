/**
 * A chat's Recent menu: its documents and files, the one opened last at the top, so going back
 * to a document after signing out is two taps (Recent, then the document) instead of a scroll
 * through the transcript for its message.
 *
 * It sits at the end of the chat's tab row, beside the tabs it opens documents into. That row is
 * in every view of the doc dock (its own row above the conversation, or the document's title bar
 * when the two share the screen) and in every kind of chat, where the header above it differs.
 * A menu, not a strip: a strip would add a fourth row over the page, which the dock keeps to three.
 */
import { File, FileText, History } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { formatRelative } from '@/lib/format-time';
import type { RecentItem } from '@/lib/chat/recent/recent-items';

export interface RecentMenuProps {
  /** Null until the list has been read. */
  readonly items: readonly RecentItem[] | null;
  readonly failure: string | null;
  /** The menu is opening: read the list again. */
  readonly onOpenMenu: () => void;
  readonly onOpenItem: (item: RecentItem) => void;
}

const TRIGGER: string = 'inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

function when(item: RecentItem): string {
  if (item.openedAt === null) return 'Not opened yet';
  const ago: string = formatRelative(item.openedAt);
  // Inside a sentence: "Opened just now", "Opened 5 minutes ago", "Opened" and a date.
  return `Opened ${ago === 'Just now' ? 'just now' : ago}`;
}

/** The list itself: under the header's button, or as a branch of the composer's "+" (ComposerAddMenu). */
export function RecentRows({ items, failure, onOpenItem }: RecentMenuProps): JSX.Element {
  return (
    <>
      {failure !== null && <p role="status" className="px-2 py-2 text-sm text-foreground" data-testid="chat-recent-failure">{failure}</p>}
      {items === null && failure === null && <p className="px-2 py-2 text-sm text-muted-foreground">Loading…</p>}
      {items !== null && items.length === 0 && (
        <p className="px-2 py-2 text-sm text-muted-foreground" data-testid="chat-recent-empty">Documents and files you open in this chat will be listed here.</p>
      )}
      {items?.map((item: RecentItem) => {
        const Icon: typeof File = item.kind === 'document' ? FileText : File;
        return (
          <DropdownMenuItem
            key={`${item.kind}:${item.id}`} onSelect={(): void => onOpenItem(item)}
            className="flex min-h-[44px] cursor-pointer items-center gap-2" data-testid="chat-recent-item" data-recent-id={item.id}
          >
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm text-foreground">{item.title}</span>
              <span className="text-xs text-muted-foreground">{when(item)}</span>
            </span>
          </DropdownMenuItem>
        );
      })}
    </>
  );
}

export function RecentMenu({ items, failure, onOpenMenu, onOpenItem }: RecentMenuProps): JSX.Element {
  return (
    <DropdownMenu modal={false} onOpenChange={(open: boolean): void => { if (open) onOpenMenu(); }}>
      <DropdownMenuTrigger asChild>
        <button type="button" className={TRIGGER} aria-label="Recent documents and files" title="Recent documents and files" data-testid="chat-recent">
          <History className="h-4 w-4" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[min(20rem,calc(100vw-1rem))] max-h-[min(24rem,70vh)] overflow-y-auto" data-testid="chat-recent-menu">
        <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">Recent in this chat</DropdownMenuLabel>
        <RecentRows items={items} failure={failure} onOpenMenu={onOpenMenu} onOpenItem={onOpenItem} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

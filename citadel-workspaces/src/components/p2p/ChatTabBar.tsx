import { useState, type ReactNode, type RefObject } from 'react';
import { ArrowLeft, ArrowRight, MessageSquare, FileText, LayoutGrid, Pencil, X, type LucideIcon } from 'lucide-react';
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@/components/ui/context-menu';
import { RenameDocumentDialog } from './RenameDocumentDialog';
import { useTabMoves, type TabMove } from './chat-tab-moves';
import { useActiveTabInView } from './chat-tab-in-view';

export interface ChatTab {
  id: string;
  /** `app`: an app installed into this conversation (use-conversation-app-tabs.ts); it is removed by uninstalling. */
  type: 'messages' | 'live_document' | 'app';
  title: string;
  documentId?: string;
  hasUnread?: boolean;  // Notification indicator for unread activity
}

interface ChatTabBarProps {
  tabs: ChatTab[];
  activeTabId: string;
  onTabSelect: (tabId: string) => void;
  onTabClose: (tabId: string) => void;
  /** Moves a document's tab to `to` among the document tabs; Messages stays first. */
  onTabMove: (tabId: string, to: number) => void;
  /** Renames the document behind a tab; rejects with the reason when the title is refused. */
  onTabRename: (documentId: string, title: string) => Promise<void>;
  /** Whether a document's rename is carried: no rename is offered for one that would refuse it. */
  renamable: (documentId: string) => boolean;
  /** Drawn at the row's end, outside its scroll: the chat's Recent menu, or null for none. */
  trailing: ReactNode;
  /** Sharing a document's title bar: on a phone, Messages is its icon (named for assistive tech), leaving the room to the document's tab. */
  inTitleBar: boolean;
}

interface TabProps {
  tab: ChatTab;
  active: boolean;
  onSelect: () => void;
  onClose?: () => void;
  onRename?: () => void;
  /** Its moves (drag, and Move left / right in its menu); null where it cannot move. */
  move: TabMove | null;
  /** In a document's title bar: on a phone, Messages is its icon and a document's title is shorter, so the bar fits. */
  inTitleBar: boolean;
}

function Tab({ tab, active, onSelect, onClose, onRename, move, inTitleBar }: TabProps): JSX.Element {
  const Icon: LucideIcon = tab.type === 'messages' ? MessageSquare : tab.type === 'app' ? LayoutGrid : FileText;
  const showNotificationDot: boolean | undefined = tab.hasUnread && !active;
  const narrowLabel: string = !inTitleBar ? 'max-w-[120px]' : tab.type === 'messages' ? 'sr-only sm:not-sr-only' : 'max-w-[88px] sm:max-w-[120px]';

  const body: JSX.Element = (
    // The tab and its close control are SIBLINGS. A real <button> nested inside
    // a role="button" is the nested-interactive pattern this project's own
    // lib/a11y.ts forbids: assistive technology reports one control where there
    // are two, and the inner one is not reliably reachable.
    <div
      {...move?.drag}
      // Not a test id: the chrome checks read every chat-tab- test id as a control, and this is the frame of one.
      data-chat-tab-slot={tab.id}
      className={`
        group flex items-center
        border-b-2 transition-all duration-150
        ${active
          ? 'border-primary text-foreground bg-background'
          : 'border-transparent text-muted-foreground hover:text-foreground hover:bg-foreground/5'
        }
      `}
    >
      <button
        type="button"
        onClick={onSelect}
        // F2 is the rename key in every file manager and tab strip; the context
        // menu is the pointer route and the header pencil the discoverable one.
        onKeyDown={onRename ? (e): void => { if (e.key === 'F2') { e.preventDefault(); onRename(); } } : undefined}
        aria-current={active ? 'page' : undefined}
        data-testid={`chat-tab-${tab.id}`}
        className="flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 px-3 cursor-pointer bg-transparent text-inherit"
      >
        <Icon className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
        <span className={`text-sm font-medium truncate ${narrowLabel}`}>{tab.title}</span>
        {showNotificationDot && (
          <>
            <span className="notification-dot animate-pulse-green" aria-hidden="true" />
            {/* The dot was the ONLY signal: nothing for a screen reader, and a
                small green-or-nothing cue for a colour-blind user. */}
            <span className="sr-only">, unread activity</span>
          </>
        )}
      </button>

      {onClose && (
        <button
          type="button"
          onClick={onClose}
          // Named for THIS tab: "Close tab" repeated down a row of tabs tells a
          // screen-reader user nothing about which one they are on.
          aria-label={`Close ${tab.title}`}
          className={`
            inline-flex h-[44px] w-[44px] items-center justify-center rounded-full hover:bg-foreground/10
            ${active ? '' : 'reveal-on-hover'}
          `}
        >
          <X className="h-3 w-3" aria-hidden="true" />
        </button>
      )}
    </div>
  );

  const moveLeft: (() => void) | null = move?.left ?? null;
  const moveRight: (() => void) | null = move?.right ?? null;
  if (!onRename && moveLeft === null && moveRight === null) return body;
  return (
    <ContextMenu modal={false}>
      <ContextMenuTrigger asChild>{body}</ContextMenuTrigger>
      <ContextMenuContent>
        {onRename && (
          <ContextMenuItem onSelect={onRename} data-testid="tab-rename">
            <Pencil className="mr-2 h-4 w-4" aria-hidden="true" />
            Rename
          </ContextMenuItem>
        )}
        {moveLeft !== null && (
          <ContextMenuItem onSelect={moveLeft} data-testid="tab-move-left">
            <ArrowLeft className="mr-2 h-4 w-4" aria-hidden="true" />
            Move left
          </ContextMenuItem>
        )}
        {moveRight !== null && (
          <ContextMenuItem onSelect={moveRight} data-testid="tab-move-right">
            <ArrowRight className="mr-2 h-4 w-4" aria-hidden="true" />
            Move right
          </ContextMenuItem>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

export function ChatTabBar({ tabs, activeTabId, onTabSelect, onTabClose, onTabMove, onTabRename, renamable, trailing, inTitleBar }: ChatTabBarProps): JSX.Element {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const row: RefObject<HTMLDivElement> = useActiveTabInView(activeTabId, tabs.length);
  const moveOf: (tabId: string) => TabMove | null = useTabMoves(tabs.filter((t) => t.type === 'live_document').map((t) => t.id), onTabMove);
  const renaming: ChatTab | undefined = tabs.find((t) => t.id === renamingId);
  return (
    // In a title bar the chip gives way first (shrink-[10000]), then the tabs scroll: on a phone, and
    // beside a docked conversation, where the document's column is narrow at any window width. No
    // scrollbar, as the room's tabs (TabRow): a classic one would make the bar taller than its row.
    <div data-surface="over" className="flex min-w-0 items-center border-b border-surface/50 bg-background">
      <div ref={row} className="flex min-w-0 flex-1 items-center overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {tabs.map((tab) => (
        <Tab
          key={tab.id}
          tab={tab}
          active={tab.id === activeTabId}
          onSelect={() => onTabSelect(tab.id)}
          inTitleBar={inTitleBar}
          move={moveOf(tab.id)}
          onClose={tab.type === 'live_document' ? (): void => onTabClose(tab.id) : undefined}
          onRename={tab.type === 'live_document' && tab.documentId !== undefined && renamable(tab.documentId) ? (): void => setRenamingId(tab.id) : undefined}
        />
      ))}
      </div>
      {trailing}
      <RenameDocumentDialog
        open={renaming !== undefined}
        currentTitle={renaming?.title ?? ''}
        onRename={(title) => onTabRename(renaming?.documentId ?? '', title)}
        onClose={() => setRenamingId(null)}
      />
    </div>
  );
}

// Default messages tab that should always be present
export const MESSAGES_TAB: ChatTab = {
  id: 'messages',
  type: 'messages',
  title: 'Messages'
};

// Helper to create a live document tab
export function createLiveDocumentTab(documentId: string, title: string): ChatTab {
  return {
    id: `doc-${documentId}`,
    type: 'live_document',
    title,
    documentId
  };
}

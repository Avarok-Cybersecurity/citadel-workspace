/**
 * Where a chat's conversation is while documents are open in it (lib/chat/doc-dock): docked
 * beside the document where the chat is wide enough, folded to a rail when the person folds it,
 * or taking turns with the document in tabs where it is not wide enough.
 *
 * The tabs keep their meaning: a document tab shows its document; Messages selects the
 * conversation, which beside a document means unfolding it and giving it the keyboard, while the
 * document stays. Whether the conversation is "in front" (its messages read as they arrive, the
 * Messages tab's unread mark kept off) follows what is on screen, not only which tab is chosen:
 * `readingTabRef` is what the read gates and unread mark are given in place of the active tab.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type MutableRefObject } from 'react';
import { dockFits, dockWidth, dockWidthRange, type DockWidthRange } from '@/lib/chat/doc-dock/dock-geometry';
import type { DockWidthPreference } from '@/lib/chat/doc-dock/dock-width-preference';
import { errorLog } from '@/lib/debug-config';
import { conversationInFront, dockView, shownDocumentTab, type DockView } from '@/lib/chat/doc-dock/dock-view';
import type { ChatTab } from '@/components/p2p/ChatTabBar';
import type { P2PTabs } from '@/components/p2p/hooks/useP2PTabs';

export interface DocDock {
  readonly view: DockView;
  /** The chat's measured width; null before it has been measured. */
  readonly chatWidth: number | null;
  /** The docked conversation's width (meaningful where the view is docked). */
  readonly width: number;
  /** How narrow and how wide the person may drag it in this chat (meaningful where docked). */
  readonly range: DockWidthRange;
  /** Keeps the width the person dragged or keyed the conversation to, on this device. */
  readonly resize: (width: number) => void;
  /** The tab whose document is shown, or null. */
  readonly shownTab: ChatTab | null;
  /** The active tab where the conversation is not in front, 'messages' where it is: for the read gates. */
  readonly readingTabRef: MutableRefObject<string>;
  readonly inFront: boolean;
  /** Bumped each time the conversation should take the keyboard (Messages chosen, unfolded). */
  readonly revealed: number;
  /** The layout reports the chat's width. */
  readonly measure: (width: number) => void;
  /** The tab bar's selection. */
  readonly select: (tabId: string) => void;
  readonly fold: () => void;
  readonly unfold: () => void;
}

const NO_RANGE: DockWidthRange = { min: 0, max: 0 };

/** The device's chosen width, read once the dock is first used. */
function useChosenWidth(preference: DockWidthPreference): number | null {
  useEffect((): void => {
    preference.load().catch((error: unknown): void => errorLog('DocDock', 'the docked conversation width was not read', error));
  }, [preference]);
  return useSyncExternalStore(preference.store.subscribe, preference.store.get);
}

export function useDocDock(tabs: P2PTabs, preference: DockWidthPreference): DocDock {
  const chosen: number | null = useChosenWidth(preference);
  const [chatWidth, setChatWidth] = useState<number | null>(null);
  const [collapsed, setCollapsed] = useState<boolean>(false);
  const [lastDocumentTabId, setLastDocumentTabId] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<number>(0);
  const { activeTabId, activeTab, tabsWithUnread, handleTabSelect, setMessagesHasUnread } = tabs;

  // The document chosen last stays beside the conversation when Messages is chosen.
  if (activeTab?.type === 'live_document' && lastDocumentTabId !== activeTabId) setLastDocumentTabId(activeTabId);

  const side: boolean = chatWidth !== null && dockFits(chatWidth);
  const shownId: string | null = shownDocumentTab({ tabs: tabsWithUnread, activeTabId, lastDocumentTabId, side });
  const shownTab: ChatTab | null = tabsWithUnread.find((t: ChatTab): boolean => t.id === shownId) ?? null;
  const view: DockView = dockView({ side, collapsed, shownDocument: shownId });
  const inFront: boolean = conversationInFront(view);

  const readingTabRef: MutableRefObject<string> = useRef<string>(activeTabId);
  useLayoutEffect((): void => { readingTabRef.current = inFront ? 'messages' : activeTabId; }, [inFront, activeTabId]);
  // What arrived while it was folded or behind its tab has been seen once it is in front again.
  useEffect((): void => { if (inFront) setMessagesHasUnread(false); }, [inFront, setMessagesHasUnread]);

  const docked: boolean = view === 'docked' || view === 'folded';
  const select: (tabId: string) => void = useCallback((tabId: string): void => {
    handleTabSelect(tabId);
    if (tabId !== 'messages' || !docked) return;
    setCollapsed(false);
    setRevealed((n: number): number => n + 1);
  }, [handleTabSelect, docked]);

  const fold: () => void = useCallback((): void => {
    setCollapsed(true);
    // Folded, the conversation is not what is chosen: the document beside it is.
    if (activeTabId === 'messages' && shownId !== null) handleTabSelect(shownId);
  }, [activeTabId, shownId, handleTabSelect]);

  const unfold: () => void = useCallback((): void => {
    setCollapsed(false);
    setRevealed((n: number): number => n + 1);
  }, []);

  const resize: (width: number) => void = useCallback((width: number): void => {
    preference.change(width).catch((error: unknown): void => errorLog('DocDock', 'the docked conversation width was not kept', error));
  }, [preference]);

  return {
    view, chatWidth, shownTab, readingTabRef, inFront, revealed, measure: setChatWidth, select, fold, unfold, resize,
    width: chatWidth === null ? 0 : dockWidth(chatWidth, chosen),
    range: chatWidth === null ? NO_RANGE : dockWidthRange(chatWidth),
  };
}

/**
 * useP2PTabs Hook
 *
 * Manages the tab system for P2PChat: the messages tab, a tab per document opened in the chat
 * (each a Citadel Docs canvas kept live with the peer: chat-document/), tab activity
 * indicators, and tab open/close/select/move/rename. Which document tabs are open, their order
 * and the one in front are kept on this device for the account (use-kept-tabs.ts), and come back
 * when the chat is opened again; a document is opened when its tab is first shown.
 */

import { useState, useEffect, useMemo, useRef, useCallback, type MutableRefObject, type Dispatch, type SetStateAction } from 'react';
import { validateDocTitle, type TitleCheck } from '@/lib/live-document-store/doc-title';
import { newChatDocumentId } from '@/lib/p2p/chat-document-id';
import { citadelApp, creatableIn } from '@/lib/citadel-apps/registry';
import { ChatTab, MESSAGES_TAB, createLiveDocumentTab } from '../ChatTabBar';
import type { KeptTab, TabState } from '@/lib/chat/tab-memory/tab-memory-rules';
import type { TabMemoryPort } from '@/lib/chat/tab-memory/tab-memory-store';
import { useKeptTabs, type KeptTabs } from './use-kept-tabs';
import type { NewChatDocumentInput } from '../LiveDocumentModal';
import type { ChatDocumentOpening, ChatDocumentTarget, OpeningPorts } from '../chat-document/chat-document-opening';
import { useChatDocuments, type ChatDocuments } from '../chat-document/use-chat-documents';
import type { DocumentPort } from '@/lib/chat/transport/chat-transport';

/** A chat document made and open. `delivered` settles with its invitation's send; a failure there has a bubble. */
export interface ChatDocumentMade {
  delivered: Promise<void>;
}

/** A document a chat message names: its id and its title. */
export interface ChatDocumentLink {
  readonly documentId: string;
  readonly title: string;
}

interface Invitation {
  /** The invitation is in the conversation, or its send settled first. */
  recorded: Promise<void>;
  delivered: Promise<void>;
}

/** A send split where its message is recorded: after that point a failure has a bubble to show it on. */
function whenRecorded(send: (onRecorded: () => void) => Promise<unknown>): Invitation {
  let markRecorded: () => void = (): void => undefined;
  const recordedSignal: Promise<void> = new Promise<void>((resolve: () => void): void => { markRecorded = resolve; });
  const delivered: Promise<void> = send((): void => markRecorded()).then((): void => undefined);
  return { recorded: Promise.race([recordedSignal, delivered]), delivered };
}

/** Opens nothing: a conversation without a document port shows no document control to reach it. */
const NO_OPENING: OpeningPorts = {
  opener: (): never => { throw new Error('This conversation has no live documents'); },
};

interface UseP2PTabsOptions {
  /** Null where the conversation has no live documents. */
  documents: DocumentPort | null;
  currentUserCid: bigint | undefined;
  /** Told of each document shown, opened or made here: the chat's Recent menu records it. */
  onShown: (document: ChatDocumentLink) => void;
  /** Where this chat's open tabs are kept; null keeps none. */
  memory: TabMemoryPort | null;
}

export interface P2PTabs {
  activeTabId: string;
  activeTabIdRef: MutableRefObject<string>;
  tabsWithUnread: (ChatTab & { hasUnread: boolean })[];
  activeTab: ChatTab | undefined;
  /** The opening of each document tab (null while it opens). */
  documents: ReadonlyMap<string, ChatDocumentOpening | null>;
  setMessagesHasUnread: Dispatch<SetStateAction<boolean>>;
  handleTabSelect: (tabId: string) => void;
  handleCloseTab: (tabId: string) => void;
  /** Moves a document's tab to `to` among the document tabs (Messages stays first). */
  handleMoveTab: (tabId: string, to: number) => void;
  handleOpenDocument: (link: ChatDocumentLink) => void;
  handleCreateDocument: (input: NewChatDocumentInput) => Promise<ChatDocumentMade>;
  handleRenameDocument: (documentId: string, title: string) => Promise<void>;
  /** Whether a document opened with a rename to offer. */
  renamable: (documentId: string) => boolean;
  retryDocument: (documentId: string) => void;
}

const tabIdOf = (state: TabState): string => (state.active === null ? MESSAGES_TAB.id : createLiveDocumentTab(state.active, '').id);
const tabsOf = (state: TabState): ChatTab[] => [MESSAGES_TAB, ...state.tabs.map((t: KeptTab): ChatTab => createLiveDocumentTab(t.id, t.title))];

export function useP2PTabs({ documents: port, currentUserCid, onShown, memory }: UseP2PTabsOptions): P2PTabs {
  const [messagesHasUnread, setMessagesHasUnread] = useState(false);
  const [tabActivity, setTabActivity] = useState<Record<string, boolean>>({});
  const documents: ChatDocuments = useChatDocuments(port?.opening ?? NO_OPENING);
  const { open: openDocument } = documents;
  // A document opens when its tab is first in front: on return only the one in front is opened.
  const openTab: (tab: KeptTab | undefined) => void = useCallback((tab: KeptTab | undefined): void => {
    if (tab !== undefined && currentUserCid !== undefined) openDocument({ docId: tab.id, title: tab.title, selfCid: currentUserCid, seed: null });
  }, [currentUserCid, openDocument]);
  const kept: KeptTabs = useKeptTabs(memory, (restored: TabState): void => openTab(restored.tabs.find((t: KeptTab): boolean => t.id === restored.active)));
  const { apply, stateRef } = kept;
  const tabs: ChatTab[] = useMemo((): ChatTab[] => tabsOf(kept.state), [kept.state]);
  const activeTabId: string = tabIdOf(kept.state);
  const activeTabIdRef: MutableRefObject<string> = useRef(activeTabId);
  const tabsRef: MutableRefObject<ChatTab[]> = useRef(tabs);
  activeTabIdRef.current = activeTabId;
  tabsRef.current = tabs;

  // A tab not in front lights up when someone else changes its document.
  useEffect(() => port?.onActivity((docId: string): void => {
    const tab: ChatTab | undefined = tabsRef.current.find(t => t.documentId === docId);
    if (tab && activeTabIdRef.current !== tab.id) setTabActivity(prev => ({ ...prev, [tab.id]: true }));
  }), [port]);

  // The tab's title follows the document's, whoever renamed it.
  useEffect(() => {
    const unsubscribe: (() => void)[] = [];
    for (const [docId, opening] of documents.openings) {
      if (opening?.kind !== 'canvas') continue;
      const follow = (): void => {
        const title: string = opening.document.title.get();
        if (stateRef.current.tabs.some((t: KeptTab): boolean => t.id === docId && t.title !== title)) apply({ kind: 'retitle', id: docId, title });
      };
      follow();
      unsubscribe.push(opening.document.title.subscribe(follow));
    }
    return (): void => { for (const stop of unsubscribe) stop(); };
  }, [documents.openings, apply, stateRef]);

  const handleTabSelect: (tabId: string) => void = useCallback((tabId: string): void => {
    const docId: string | null = tabsRef.current.find(t => t.id === tabId)?.documentId ?? null;
    if (tabId === 'messages') setMessagesHasUnread(false);
    else if (docId === null) return;
    apply({ kind: 'activate', id: docId });
    openTab(stateRef.current.tabs.find((t: KeptTab): boolean => t.id === docId));
    setTabActivity(prev => ({ ...prev, [tabId]: false }));
  }, [apply, openTab, stateRef]);

  const handleCloseTab: (tabId: string) => void = useCallback((tabId: string): void => {
    const docId: string | undefined = tabsRef.current.find(t => t.id === tabId)?.documentId;
    if (docId !== undefined) apply({ kind: 'close', id: docId });
  }, [apply]);

  const handleMoveTab: (tabId: string, to: number) => void = useCallback((tabId: string, to: number): void => {
    const docId: string | undefined = tabsRef.current.find(t => t.id === tabId)?.documentId;
    if (docId !== undefined) apply({ kind: 'move', id: docId, to });
  }, [apply]);

  const showDocument: (target: Omit<ChatDocumentTarget, 'selfCid'>) => void = useCallback((target: Omit<ChatDocumentTarget, 'selfCid'>): void => {
    // Without an account the pane says so (P2PChat); there is nothing to open it as.
    if (currentUserCid !== undefined) openDocument({ ...target, selfCid: currentUserCid });
    onShown({ documentId: target.docId, title: target.title });
    apply({ kind: 'open', tab: { id: target.docId, title: target.title } });
  }, [currentUserCid, openDocument, onShown, apply]);

  const handleOpenDocument: (link: ChatDocumentLink) => void = useCallback(({ documentId, title }: ChatDocumentLink): void => {
    if (port === null) return;
    showDocument({ docId: documentId, title, seed: null });
  }, [showDocument, port]);

  const handleCreateDocument: (input: NewChatDocumentInput) => Promise<ChatDocumentMade> = useCallback(async ({ app, title, initialContent }: NewChatDocumentInput): Promise<ChatDocumentMade> => {
    // Was `if (!currentUserCid) return;` — a success-shaped no-op that closed
    // the modal and cleared the compose box having created nothing.
    if (currentUserCid === undefined) throw new Error('Cannot create a document before the session has a CID');
    if (port === null) throw new Error('This conversation has no live documents');
    // The picker offers only apps a chat can make; this refuses one a caller got around it with.
    if (!creatableIn(citadelApp(app), 'chat')) throw new Error(`${citadelApp(app).name} documents cannot be made in a chat yet.`);
    const checked: TitleCheck = validateDocTitle(title);
    if (!checked.ok) throw new Error(checked.reason);
    const docId: string = newChatDocumentId();
    // Opened once the invitation is in the conversation, not once the network has carried it.
    // Awaiting the whole send (CheckState, the leader's ack, the agent's transmit) left the
    // document closed behind "Creating...", and closed for good on a delivery failure although
    // it existed. A text message stops waiting at the same point (useP2PCompose).
    const invitation: Invitation = whenRecorded((onRecorded: () => void): Promise<unknown> =>
      port.invite({ docId, title: checked.title, onRecorded }));
    // No catch: a failure before the invitation exists is LiveDocumentModal's to render
    // ("Could not create the document…"); swallowing it here made that branch unreachable.
    await invitation.recorded;
    // The typed message becomes the document's first paragraphs, written by the canvas as it opens.
    showDocument({ docId, title: checked.title, seed: initialContent.trim() === '' ? null : initialContent });
    return { delivered: invitation.delivered };
  }, [port, currentUserCid, showDocument]);

  const tabsWithUnread: (ChatTab & { hasUnread: boolean })[] = tabs.map(tab => ({
    ...tab,
    hasUnread: tab.id === 'messages' ? messagesHasUnread : tabActivity[tab.id] || false,
  }));

  return {
    activeTabId,
    activeTabIdRef,
    tabsWithUnread,
    activeTab: tabs.find(t => t.id === activeTabId),
    documents: documents.openings,
    setMessagesHasUnread,
    handleTabSelect,
    handleCloseTab,
    handleMoveTab,
    handleOpenDocument,
    handleCreateDocument,
    handleRenameDocument: documents.rename,
    renamable: (documentId: string): boolean => {
      const opening: ChatDocumentOpening | null | undefined = documents.openings.get(documentId);
      return opening?.kind === 'canvas' && opening.document.rename !== null;
    },
    retryDocument: documents.retry,
  };
}

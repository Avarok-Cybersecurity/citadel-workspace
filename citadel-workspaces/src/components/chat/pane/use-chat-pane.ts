/**
 * Everything the chat pane holds, over one transport: the tabs and their documents, the
 * transcript, the composer, scroll-following and read-on-catch-up, and how files leave.
 *
 * These are the direct chat's hooks, unchanged in what they do; only their wiring moved here
 * from P2PChat, so a node channel and a peer group run the same code.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type MutableRefObject, type RefObject } from 'react';
import { useP2PMessages, useP2PTabs } from '@/components/p2p/hooks';
import { useP2PCompose } from '@/components/p2p/hooks/useP2PCompose';
import { useCatchUpRead } from '@/components/p2p/hooks/use-catch-up-read';
import { useChatFileSend, type ChatFileSend } from '@/components/p2p/hooks/use-chat-file-send';
import { useStickToBottom, type StickToBottom } from '@/components/chat/use-stick-to-bottom';
import type { ChatDocumentLink, P2PTabs } from '@/components/p2p/hooks/useP2PTabs';
import { fileNameIn, reopenable } from '@/lib/chat/recent/named-items';
import { useRecentChat, type RecentChat } from './recent/use-recent-chat';
import { useChatOpenRequest } from './recent/use-chat-open-request';
import { useDocDock, type DocDock } from './doc-dock/use-doc-dock';
import { dockWidthPreference } from '@/lib/chat/doc-dock/dock-width-device';
import type { UseP2PMessagesReturn } from '@/components/p2p/hooks/useP2PMessages-types';
import type { PauseView } from '@/components/p2p/hooks/use-peer-pause';
import type { GroupRestriction } from '@/components/chat/group-restriction';
import type { ChatMessage, ChatTransport } from '@/lib/chat/transport/chat-transport';

export interface ChatPaneModel {
  scrollRef: RefObject<HTMLDivElement>;
  tabs: P2PTabs;
  /** Where the conversation is while a document is open: docked beside it, folded, or behind its tab. */
  dock: DocDock;
  messages: UseP2PMessagesReturn;
  compose: ReturnType<typeof useP2PCompose>;
  stick: StickToBottom;
  fileSend: ChatFileSend;
  paused: boolean;
  sendGate: GroupRestriction;
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  /** This account's recently opened documents and files here. */
  recent: RecentChat;
  /** Opens a received file by its transfer, recording it in Recent. */
  openFile: (transferId: string) => void;
  /** The composer's Send: the staged files through the file-send entry, then the message. */
  submit: () => void;
}

const isOwn = (m: ChatMessage): boolean => m.author.own;

export function useChatPane(transport: ChatTransport, pause: PauseView | null): ChatPaneModel {
  const scrollRef: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const pinnedRef: MutableRefObject<boolean> = useRef<boolean>(true); // the reader is at the bottom
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);

  const recent: RecentChat = useRecentChat(transport.recent);
  const { note } = recent;
  const onShown: (d: ChatDocumentLink) => void = useCallback((d: ChatDocumentLink): void => {
    if (reopenable(d.documentId)) note({ kind: 'document', id: d.documentId, title: d.title });
  }, [note]);
  const tabs: P2PTabs = useP2PTabs({ documents: transport.documents, currentUserCid: transport.self?.cid, onShown });
  const { setMessagesHasUnread } = tabs;
  const dock: DocDock = useDocDock(tabs, dockWidthPreference);
  // Read and unread follow what is on screen: docked beside a document, the conversation is in front.
  const activeTabIdRef: MutableRefObject<string> = dock.readingTabRef;
  const messages: UseP2PMessagesReturn = useP2PMessages({
    transport, activeTabIdRef, scrollRef, pinnedRef,
    onUnreadMessage: useCallback((): void => setMessagesHasUnread(true), [setMessagesHasUnread]),
  });
  const compose: ReturnType<typeof useP2PCompose> = useP2PCompose({
    transport, messages: messages.messages, editMessage: messages.handleEditMessage, createDocument: tabs.handleCreateDocument,
  });

  const onCaughtUp: () => void = useCatchUpRead(transport.history, activeTabIdRef, pinnedRef);
  const stick: StickToBottom = useStickToBottom(scrollRef, messages.messages, `Messages with ${transport.counterpart.name}`, isOwn, { pinnedRef, onCaughtUp });

  // Paused: the link is down on purpose. Messages still send and queue; files need the live link.
  const paused: boolean = pause === 'paused';
  const fileSend: ChatFileSend = useChatFileSend({
    files: transport.files, recipient: transport.counterpart.name, viewingDocument: !dock.inFront, paused,
  });

  // Notifications for this conversation are read while its messages are in front.
  const { history } = transport;
  useEffect((): void => { if (dock.inFront) history.clearNotices(); }, [history, dock.inFront]);

  const sendGate: GroupRestriction = useSyncExternalStore(transport.sendGate.subscribe, transport.sendGate.get);

  const openFile = (transferId: string): void => {
    note({ kind: 'file', id: transferId, title: fileNameIn(messages.messages, transferId) });
    fileSend.fileTransfer.handleOpenFile(transferId);
  };

  useChatOpenRequest(transport.conversationKey, tabs.handleOpenDocument, openFile);

  const submit = (): void => {
    void fileSend.staged.sendAll();
    void compose.handleSendMessage();
  };

  return { scrollRef, tabs, dock, messages, compose, stick, fileSend, paused, sendGate, settingsOpen, setSettingsOpen, recent, openFile, submit };
}

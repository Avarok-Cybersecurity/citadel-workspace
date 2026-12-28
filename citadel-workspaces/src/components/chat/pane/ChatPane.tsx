/**
 * The one chat pane: a direct chat, a node channel and a peer group all render here.
 *
 * Text and markdown, live documents in tabs, files, replies, edits, reactions, ticks, retry,
 * drafts and history paging are the direct chat's, extracted unchanged. What a conversation can
 * do comes from its transport (lib/chat/transport): a control whose port is absent is not shown,
 * so nothing here answers "not available in this chat". Only what sits above the tabs differs
 * between kinds (a peer's connection header, a channel's roster), and the caller supplies it.
 */
import { SeenByContext } from '@/components/chat/seen-by/seen-by-context';
import { useCallback, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { countOpenChat } from '@/lib/chat/open-chats';
import type { PeerPresence } from '@/lib/p2p';
import { restrictionText } from '@/components/chat/group-restriction';
import { NewMessagesPill } from '@/components/chat/NewMessagesPill';
import { ChatTabBar } from '@/components/p2p/ChatTabBar';
import { ComposeContextBanner } from '@/components/p2p/ComposeContextBanner';
import { NotSentNotice } from './NotSentNotice';
import { ChooseAgainNotice } from './ChooseAgainNotice';
import '@/lib/chat/chat-carry';
import '@/lib/chat/kept-text/kept-text-page';
import '@/components/update/UnsentNote';
import { ChatDocumentPane } from '@/components/p2p/chat-document/ChatDocumentPane';
import type { ChatDocumentOpening } from '@/components/p2p/chat-document/chat-document-opening';
import { LiveDocumentModal } from '@/components/p2p/LiveDocumentModal';
import { ChatFileDialogs } from '@/components/p2p/ChatFileDialogs';
import { ChatDropTarget } from '@/components/p2p/ChatDropTarget';
import { ChatSettingsPanel } from '@/components/p2p/ChatSettingsPanel';
import type { PauseView } from '@/components/p2p/hooks/use-peer-pause';
import type { ChatTransport, Typist } from '@/lib/chat/transport/chat-transport';
import { MessageList } from './MessageList';
import { TypingAnnouncer } from './TypingAnnouncer';
import { AttachmentIOContext, TransferReaderContext, keptWhere, type AttachmentIO, type TransferReader } from '@/components/chat/attachments/attachment-io';
import type { SharedFile } from '@/lib/chat/attachments/shared-file';
import { browserDocumentFiles } from '@/lib/document-files';
import { ServerUploadStatus } from '@/components/chat/attachments/ServerUploadStatus';
import { MessageInput } from './MessageInput';
import { paneTestIds, type PaneTestIds } from './pane-test-ids';
import { useChatPane, type ChatPaneModel } from './use-chat-pane';
import { DocDockLayout } from './doc-dock/DocDockLayout';
import { browserEmojiUsage } from '@/lib/reactions/emoji-usage-store';
import { RecentMenu } from './recent/RecentMenu';
import { recentItems, type RecentItem } from '@/lib/chat/recent/recent-items';
import { namedInTranscript } from '@/lib/chat/recent/named-items';
import { useReportDocumentBeside } from './document-beside';
import type { ChatTab } from '@/components/p2p/ChatTabBar';
import type { ConversationPlace } from '@/lib/citadel-apps/placement';
import { ConversationApps } from '@/components/citadel-apps/conversation/ConversationApps';
import { ConversationAppPane, CONVERSATION_TAB } from '@/components/citadel-apps/conversation/ConversationAppPane';
import { ConversationWithPanel } from '@/components/citadel-apps/conversation/ConversationWithPanel';
import { appOfTab, appTabId, useConversationAppTabs } from '@/components/citadel-apps/conversation/use-conversation-app-tabs';

const NO_ACCOUNT: ChatDocumentOpening = { kind: 'unopened', reason: { kind: 'no-account' } };

/** What the pane knows that the part above its tabs shows. */
export interface ChatPaneStatus {
  /** Who is typing now. */
  readonly typing: readonly Typist[];
  readonly presence: PeerPresence | null;
  readonly connected: boolean;
  /** The counterpart has accepted (always, where no one has to). */
  readonly accepted: boolean;
  /** Opens the conversation's settings; null where it has none. */
  readonly openSettings: (() => void) | null;
  /** A document is on screen (beside the conversation or in its tab): its title bar holds `titleBarNote`. */
  readonly documentShown: boolean;
}

interface ChatPaneProps {
  transport: ChatTransport;
  /** Everything above the tabs: the header, its banners and a docked call. */
  header: (status: ChatPaneStatus) => ReactNode;
  /** The link's pause state where the conversation can be paused; null where it cannot. */
  pause: PauseView | null;
  /**
   * What the header says that moves into the document's title bar while a document is on screen
   * (a channel's roster), so it takes no row of its own; null where nothing moves.
   */
  titleBarNote: ((status: ChatPaneStatus) => ReactNode) | null;
  /** The conversation whose installed apps are its tabs (a chat, or the Scratchpad); null for none. */
  apps: ConversationPlace | null;
}

/**
 * Keyed by the reader: each message is stamped mine or theirs by the reader its transport was made
 * with, and a pane opened before the tab knew its reader held every message as the other
 * person's. When the reader lands the pane starts over rather than merge fresh stamps under stale ones.
 */
export function ChatPane(props: ChatPaneProps): JSX.Element {
  const reader: string = props.transport.self?.cid.toString() ?? 'no-reader';
  useLayoutEffect(countOpenChat, []);
  return <ConversationApps place={props.apps}><ConversationWithPanel place={props.apps}><ConversationPane key={reader} {...props} /></ConversationWithPanel></ConversationApps>;
}

function ConversationPane({ transport, header, pause, titleBarNote, apps }: ChatPaneProps): JSX.Element {
  const pane: ChatPaneModel = useChatPane(transport, pause);
  const appTabs: readonly ChatTab[] = useConversationAppTabs(apps);
  const [chosenApp, setChosenApp] = useState<string | null>(null);
  // An app uninstalled while its tab is in front leaves the conversation in front.
  const shownApp: string | null = chosenApp !== null && appTabs.some((t: ChatTab): boolean => t.id === appTabId(chosenApp)) ? chosenApp : null;
  const read: ((file: SharedFile) => Promise<Uint8Array>) | null = transport.files?.read ?? null;
  const readTransfer: TransferReader | null = transport.files?.readTransfer ?? null;
  const where: string = keptWhere(transport.files?.modes ?? []);
  const attachmentIO: AttachmentIO | null = useMemo((): AttachmentIO | null => (read === null ? null : { read, files: browserDocumentFiles, where }), [read, where]);
  const { tabs, messages: list, compose, fileSend } = pane;
  const ids: PaneTestIds = paneTestIds(transport.kind);
  const { counterpart, features, self } = transport;
  // Held until then. A live link is acceptance too: no link exists between peers who are not registered.
  const awaitingAcceptFrom: string | null = list.isRegistered || list.isConnected ? null : counterpart.name;
  const { dock } = pane;
  const viewedDocument: string | null = dock.shownTab?.documentId ?? null;
  // The document's title bar is on screen wherever the document is (DocDockLayout shows it in every view but 'conversation').
  const documentShown: boolean = shownApp === null && viewedDocument !== null && dock.view !== 'conversation';
  // Wherever it is, the chat's tabs share that title bar (the chosen tab names the document), so they
  // take no row of their own; with the conversation alone (a phone's other turn) they keep their row.
  // Only beside the conversation is there room for the node's tabs to move up into the office header.
  useReportDocumentBeside(shownApp === null && viewedDocument !== null && dock.view !== 'document');
  const { recent } = pane;
  const recentList: readonly RecentItem[] | null = useMemo((): readonly RecentItem[] | null => (
    recent.opened === null ? null : recentItems(recent.opened, namedInTranscript(list.messages))
  ), [recent.opened, list.messages]);
  const openRecent = (item: RecentItem): void => {
    if (item.kind === 'document') tabs.handleOpenDocument({ documentId: item.id, title: item.title });
    else pane.openFile(item.id);
  };
  const recentMenu: JSX.Element | null = !recent.available ? null : (
    <RecentMenu items={recentList} failure={recent.failure} onOpenMenu={recent.refresh} onOpenItem={openRecent} />
  );
  const barTabs: ChatTab[] = useMemo((): ChatTab[] => [...tabs.tabsWithUnread, ...appTabs], [tabs.tabsWithUnread, appTabs]);
  const selectTab = (tabId: string): void => {
    const app: string | null = appOfTab(tabId);
    setChosenApp(app);
    if (app === null) dock.select(tabId);
  };
  const tabBar: JSX.Element = <ChatTabBar tabs={barTabs} activeTabId={shownApp === null ? tabs.activeTabId : appTabId(shownApp)} onTabSelect={selectTab} onTabClose={tabs.handleCloseTab} onTabMove={tabs.handleMoveTab} onTabRename={tabs.handleRenameDocument} renamable={tabs.renamable} trailing={recentMenu} inTitleBar={documentShown} />;
  // A row of one tab is not drawn. Its Recent list goes into the composer's "+" (ComposerAddMenu), at every
  // width; the row stays only where the chat has no "+" to hold it.
  const tabRowFolded: boolean = (features.files || features.markdown || features.documents) && !documentShown && barTabs.length === 1;
  const focusConversation: () => void = useCallback((): void => { compose.inputRef.current?.focus(); }, [compose.inputRef]);
  const restricted: string | null = restrictionText(pane.sendGate, 'send messages');
  const status: ChatPaneStatus = {
    typing: list.typing, presence: list.peerPresence, connected: list.isConnected, accepted: list.isRegistered,
    openSettings: transport.settings === null ? null : (): void => pane.setSettingsOpen(true), documentShown,
  };

  return (
    <AttachmentIOContext.Provider value={attachmentIO}>
    <TransferReaderContext.Provider value={readTransfer}>
    <ChatDropTarget className="h-full flex flex-col bg-background" testId={ids.root['data-testid']} recipient={counterpart.name} hint="They wait above the message box until you press Send." {...fileSend.drop}>
      {header(status)}
      {features.typing && <TypingAnnouncer typing={list.typing} />}
      {!documentShown && !tabRowFolded && <div className="contents" data-while-typing="away">{tabBar}</div>}

      {shownApp !== null && apps !== null ? <ConversationAppPane key={shownApp} appId={shownApp} place={apps} tabId={CONVERSATION_TAB} /> : (
      <DocDockLayout dock={dock} unread={tabs.tabsWithUnread[0]?.hasUnread === true} focusConversation={focusConversation}
        document={viewedDocument === null || dock.shownTab === null ? null : (
          <ChatDocumentPane
            key={viewedDocument} docId={viewedDocument} title={dock.shownTab.title} peerName={counterpart.name} sharedWith={transport.documents?.sharedWith ?? ''} selfName={self?.displayName ?? 'You'}
            tabs={documentShown ? tabBar : null} note={documentShown && titleBarNote !== null ? titleBarNote(status) : null}
            opening={self === null ? NO_ACCOUNT : tabs.documents.get(viewedDocument) ?? null}
            onRetry={(): void => tabs.retryDocument(viewedDocument)}
            onRename={(title: string): Promise<void> => tabs.handleRenameDocument(viewedDocument, title)}
          />
        )}>
          <>
            <div className="relative flex min-h-0 flex-1 flex-col" {...ids.log}>
            <SeenByContext.Provider value={transport.seenBy}>
            <MessageList
              ref={pane.scrollRef} messages={list.messages} greeting={counterpart.greeting} emptyHeading={counterpart.emptyHeading} namesSenders={features.namesSenders} deliveryTicks={features.deliveryTicks}
              selfCid={self?.cid ?? null} reactorName={transport.reactorName} awaitingAcceptFrom={awaitingAcceptFrom}
              isLoadingMore={list.isLoadingMore} isLoadingHistory={list.isLoadingHistory} hasMorePages={list.hasMorePages} missing={list.missing}
              onLoadOlder={(): void => { void list.loadOlderMessages(); }} olderPagesError={list.olderPagesError}
              onScroll={list.handleScroll} onRetryMessage={list.handleRetryMessage}
              onOpenDocument={tabs.handleOpenDocument}
              onAcceptTransfer={fileSend.fileTransfer.handleAcceptTransfer}
              onDeclineTransfer={fileSend.fileTransfer.handleDeclineTransfer}
              onCancelTransfer={fileSend.fileTransfer.handleCancelTransfer}
              onOpenFile={pane.openFile}
              onEditMessage={features.revise ? compose.handleStartEdit : null}
              onDeleteMessage={features.revise ? list.handleDeleteMessage : null}
              onReplyMessage={compose.handleReplyMessage}
              focusComposer={(): void => { compose.inputRef.current?.focus(); }}
              onReactMessage={features.reactions ? list.handleReactMessage : null}
              unreadFromId={pane.opening?.kind === 'unread' ? pane.opening.firstUnreadId : null}
              frequentReactions={pane.frequentReactions} onReactionAdded={browserEmojiUsage.record}
              typing={features.typing ? list.typing : null}
            />
            </SeenByContext.Provider>
            <NewMessagesPill count={pane.stick.unseen} onView={pane.stick.reveal} />
            </div>
            <ServerUploadStatus view={fileSend.fileTransfer.upload} />
            <NotSentNotice reason={compose.inputMessage.trim() === '' ? null : compose.notSent} onRetry={pane.submit} />
            <ChooseAgainNotice shown={fileSend.staged.chooseAgain} onDismiss={fileSend.staged.dismissChooseAgain} />
            <ComposeContextBanner replyingTo={compose.replyingTo} editingMessage={compose.editingMessage} onCancel={compose.cancelComposeContext} />
            {restricted !== null ? (
              // A role without the permission gets the reason, not a box that silently refuses.
              <div className="p-4 border-t border-border">
                <p className="text-sm text-muted-foreground" {...ids.restricted}>{restricted}</p>
              </div>
            ) : (
              <MessageInput
                ref={compose.inputRef} features={features} testId={ids.input['data-testid']}
                recipient={counterpart.name}
                recent={tabRowFolded && recent.available ? { items: recentList, failure: recent.failure, onOpenMenu: recent.refresh, onOpenItem: openRecent } : null}
                inputMessage={compose.inputMessage} messageType={compose.messageType}
                showMarkdownPreview={compose.showMarkdownPreview} paused={pane.paused} isSending={compose.isSending} awaitingAcceptFrom={awaitingAcceptFrom}
                onInputChange={compose.setInputMessage} onInputFocus={compose.handleInputFocus}
                onInputBlur={compose.handleInputBlur} onSubmit={pane.submit}
                onFileClick={fileSend.openDialog} stagedFiles={fileSend.staged.files} onUnstageFile={fileSend.staged.remove} linkCard={compose.linkCard.card} onRemoveLinkCard={(): void => { compose.linkCard.dismiss(); compose.inputRef.current?.focus(); }} onFormat={compose.applyFormat} fileDestination={transport.files?.destination ?? null} destinationEndToEnd={transport.files?.endToEnd === true}
                onTogglePreview={(): void => compose.setShowMarkdownPreview((prev: boolean): boolean => !prev)}
                onMessageTypeChange={compose.handleMessageTypeChange}
              />
            )}
          </>
      </DocDockLayout>
      )}

      <LiveDocumentModal isOpen={compose.showDocModal} onClose={compose.closeDocModal} onCreateDocument={compose.handleDocCreate} initialContent={compose.inputMessage} />
      {transport.files !== null && <ChatFileDialogs send={fileSend} files={transport.files} picker={ids.picker} peerName={counterpart.name} />}
      {transport.settings !== null && (
        <ChatSettingsPanel isOpen={pane.settingsOpen} onClose={(): void => pane.setSettingsOpen(false)} peerCid={transport.settings.key} peerName={counterpart.name} />
      )}
    </ChatDropTarget>
    </TransferReaderContext.Provider>
    </AttachmentIOContext.Provider>
  );
}

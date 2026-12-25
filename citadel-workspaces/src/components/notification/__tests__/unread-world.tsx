/**
 * The world the unread tests run in: the real notification service, the real agent-event applier
 * over a real ConversationManager, the real group store, and the surfaces as the app renders them.
 *
 * One spy, set by each test: getConnectionInfo is the session identity the agent's sign-in writes,
 * which jsdom cannot produce. Nothing else is stood in for.
 */
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ConversationEvent, ConversationEventKind, ConversationMetadata } from 'citadel-internal-service-wasm-client';
import { DocumentTitle } from '@/components/DocumentTitle';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { WorkspaceContext, useWorkspace, type WorkspaceState } from '@/contexts/WorkspaceContext';
import NotificationCenter from '../NotificationCenter';
import { createConversationEventApplier } from '@/lib/agent-conversations/conversation-events';
import { ConversationManager } from '@/lib/p2p/conversation-manager';
import { agentArrival, type ArrivalNotice } from '@/lib/p2p/message-arrival-notification';
import { registerPeerNoticeReads } from '@/lib/p2p/peer-notice-reads';
import { notificationService } from '@/lib/notification-service';
import { eventEmitter } from '@/lib/event-emitter';
import type { P2PMessage } from '@/lib/p2p/p2p-types';

export const WORKSPACE: string = 'Tidewater';

function WithWorkspace({ children }: { children: JSX.Element }): JSX.Element {
  const base: WorkspaceState = useWorkspace().state;
  return <WorkspaceContext.Provider value={{ state: { ...base, workspace: { id: 'w', name: WORKSPACE, acceptedDomains: [] } } }}>{children}</WorkspaceContext.Provider>;
}

/** The bell and the tab title, mounted as the workspace shell mounts them. */
export function renderSurfaces(): void {
  render(
    <ConfirmDialogProvider>
      <MemoryRouter initialEntries={['/workspace']}>
        <WithWorkspace><><DocumentTitle /><NotificationCenter /></></WithWorkspace>
      </MemoryRouter>
    </ConfirmDialogProvider>,
  );
}

/** The number on the bell, 0 with no badge. */
export function bellCount(): number {
  const badge: Element | null = document.querySelector('[data-testid="notification-badge"]');
  return badge === null ? 0 : Number(badge.textContent);
}

/** The number in the tab title, 0 with none. */
export function titleCount(): number {
  const match: RegExpMatchArray | null = /^\((\d+)\) /.exec(document.title);
  return match === null ? 0 : Number(match[1]);
}

/** The Active Sessions strip's badge for `cid` (useOrphanSessions reads the same map). */
export function navbarCount(cid: bigint): number {
  return notificationService.getUnreadCountsByCid().get(cid.toString()) ?? 0;
}

export interface PeerWorld {
  readonly conversations: ConversationManager;
  apply(event: ConversationEvent): Promise<void>;
  /** A message from `peer` to `own`, as the agent announces it. */
  arrives(id: string, unreadCount: number): Promise<void>;
  /** The agent's `mark_read`, as every window attached to the session hears it. */
  readByAgent(ids: readonly string[]): Promise<void>;
  /** The agent's `Cleared`: the conversation's messages are gone. */
  clearedByAgent(): Promise<void>;
  /** The sidebar row's badge: the agent's count. */
  sidebarCount(): number;
  stop(): void;
}

let seq: bigint = 0n;

export function peerWorld(own: bigint, peer: bigint): PeerWorld {
  const conversations: ConversationManager = new ConversationManager({ getCurrentCid: async () => own, maxMessagesPerConversation: 100, maxQueueSize: 100 });
  const arrival: ArrivalNotice = {
    shouldShowNotification: (): boolean => true,
    getConversations: () => conversations.getConversationsMap(),
    addNotification: (title, body, senderId, messageId, recipient, data) =>
      notificationService.addMessageNotification(title, body, senderId, messageId, recipient, data),
  };
  const apply: (event: ConversationEvent) => Promise<void> = createConversationEventApplier({
    ownCid: async () => own,
    getOrCreateConversation: (p, u) => conversations.getOrCreateConversation(p, u),
    holdInMemory: (p, m) => conversations.holdInMemory(p, m),
    clearMessages: (p) => conversations.clearMessages(p),
    notifyMessage: (): void => {},
    notifyStatus: (): void => {},
    notifyArrived: agentArrival(arrival),
    emit: (name, data) => eventEmitter.emit(name, data),
    resync: async (): Promise<void> => {},
  });
  const stopSource: () => void = registerPeerNoticeReads((p) => conversations.getConversation(p));
  const event = (kind: ConversationEventKind, extra: Partial<ConversationEvent>): ConversationEvent => {
    seq += 1n;
    return { cid: own, peer_cid: peer, seq, kind, message: null, message_id: null, metadata: null, account_username: 'me', peer_username: 'bob', preview: '', request_id: null, ...extra };
  };
  const metadata = (unreadCount: number): ConversationMetadata => ({
    peerCid: peer, ownerCid: own, totalMessageCount: 1, oldestMessageTimestamp: 1000, newestMessageTimestamp: 1000,
    latestPage: 0, messagesPerPage: 50, unreadCount, lastMessageIndex: 1, lastUpdated: 0,
  });
  const message = (id: string, status: P2PMessage['status']): P2PMessage => ({
    id, content: `text of ${id}`, sender_cid: peer, recipient_cid: own, timestamp: 1000, index: 1, status, message_type: 'text',
  });
  return {
    conversations,
    apply,
    arrives: (id: string, unreadCount: number): Promise<void> => apply(event('Appended', { message: message(id, 'delivered'), metadata: metadata(unreadCount) })),
    readByAgent: async (ids: readonly string[]): Promise<void> => {
      for (const id of ids) await apply(event('Updated', { message: message(id, 'read') }));
      await apply(event('MetadataChanged', { metadata: metadata(0) }));
    },
    clearedByAgent: (): Promise<void> => apply(event('Cleared', { metadata: metadata(0) })),
    sidebarCount: (): number => conversations.getConversation(peer)?.unreadCount ?? 0,
    stop: stopSource,
  };
}

/** Every surface's number for `cid`'s tab, read the way each surface reads it. */
export function surfaces(cid: bigint): { bell: number; title: number; navbar: number } {
  return { bell: bellCount(), title: titleCount(), navbar: navbarCount(cid) };
}

/** All three notice surfaces showing `n`. */
export function allShow(n: number): { bell: number; title: number; navbar: number } {
  return { bell: n, title: n, navbar: n };
}

/** Every notice gone, so the next test starts from none. */
export function clearNotices(): void {
  for (const notice of notificationService.getNotifications()) notificationService.removeNotification(notice.id);
}

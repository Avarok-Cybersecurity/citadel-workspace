/**
 * A computer's two agents each keep what was said while they had the account. Until the two are
 * together an open chat says where the rest is, and shows it as soon as it is there.
 *
 * The chat's own wiring (useP2PMessages + MessageList) over the real peer transport, messenger
 * and agent request path. The stand-in is the agent that answers ConversationPage.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { useRef, type RefObject, type MutableRefObject } from 'react';
import type { EarlierMessages } from 'citadel-internal-service-wasm-client';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { registerConversationSender } from '@/lib/agent-conversations/requests';
import { HISTORY_CHANGED } from '@/lib/agent-conversations/history-changed';
import { keptHistory, NOTHING_KEPT, type KeptHistory } from '@/lib/agent-conversations/kept-history';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { eventEmitter } from '@/lib/event-emitter';
import { instanceManager } from '@/lib/multi-instance/instance-manager';
import { useP2PMessages } from '../useP2PMessages';
import { MessageList } from '@/components/chat/pane/MessageList';
import { listProps } from '@/components/chat/pane/__tests__/doubles/list-props';
import { peerTransportFor } from '@/components/p2p/__tests__/doubles/peer-transport';
import type { ChatTransport } from '@/lib/chat/transport/chat-transport';
import { installHostingAgent, settle, PEER, OWN } from './hosting-agent';

interface Answering { texts: string[]; earlier: EarlierMessages | undefined }
/** The agent the page is on. */
let agent: Answering;
let transport: ChatTransport;

function answer(): void {
  registerConversationSender(async (request: Record<string, unknown>): Promise<void> => {
    const [variant, body] = Object.entries(request)[0] as [string, { request_id: string }];
    const reply = (message: Record<string, unknown>): void => queueMicrotask(() => eventEmitter.emit('websocket-message', message));
    if (variant === 'ConversationMarkRead') reply({ ConversationUpdated: { request_id: body.request_id, message: null } });
    if (variant !== 'ConversationPage') return;
    const messages: Record<string, unknown>[] = agent.texts.map((content: string, i: number) => (
      { id: content, content, sender_cid: PEER, recipient_cid: OWN, timestamp: 1_000 + i, index: i, status: 'delivered', message_type: 'text' }));
    const none: boolean = messages.length === 0;
    reply({ ConversationPageResponse: {
      request_id: body.request_id, cid: OWN, peer_cid: PEER, earlier: agent.earlier,
      metadata: none ? null : { peerCid: PEER, ownerCid: OWN, totalMessageCount: messages.length, oldestMessageTimestamp: 1_000, newestMessageTimestamp: 2_000,
        latestPage: 0, messagesPerPage: 50, unreadCount: 0, lastMessageIndex: messages.length, lastUpdated: 2_000 },
      page: none ? null : { peerCid: PEER, pageNumber: 0, messages, timestamps: { minTimestamp: 0, maxTimestamp: 0 } },
    } });
  });
}

const noop = (): void => undefined;

function Chat(): JSX.Element {
  const viewport: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const tab: MutableRefObject<string> = useRef<string>('messages');
  const pinnedRef: MutableRefObject<boolean> = useRef<boolean>(true);
  const chat: ReturnType<typeof useP2PMessages> = useP2PMessages({ transport, activeTabIdRef: tab, scrollRef: viewport, pinnedRef, onUnreadMessage: noop });
  return <MessageList {...listProps(chat.messages)} ref={viewport} selfCid={OWN} isLoadingHistory={chat.isLoadingHistory} hasMorePages={chat.hasMorePages} missing={chat.missing} />;
}

async function open(answering: Answering): Promise<void> {
  agent = answering;
  render(<ConfirmDialogProvider><Chat /></ConfirmDialogProvider>);
  await settle();
}

const note = (): Promise<HTMLElement> => screen.findByTestId('chat-missing-history', undefined, { timeout: 5_000 });
const noNote = (): Promise<void> => vi.waitFor((): void => expect(screen.queryByTestId('chat-missing-history')).toBeNull(), { timeout: 5_000 });

beforeEach(async () => {
  instanceManager.setLeader(true, instanceManager.instanceId);
  await installHostingAgent();
  answer();
  transport = peerTransportFor({ cid: PEER, name: 'Josef' }, OWN);
  agentMode.set('worker');
  keptHistory.set(NOTHING_KEPT);
});
afterEach(() => vi.restoreAllMocks());

describe('a chat with earlier messages at the installed agent', () => {
  it('says so, and does not say there are none', async () => {
    await open({ texts: [], earlier: 'WithInstalledAgent' });
    expect((await note()).textContent).toBe('Earlier messages in this chat are kept by the Citadel Agent on this computer. They come back when it is running.');
    expect(screen.queryByText(/no messages yet/i)).toBeNull();
  });

  it('does not claim to know what an older agent did not say', async () => {
    await open({ texts: ['said here'], earlier: 'MaybeWithInstalledAgent' });
    expect((await note()).textContent).toContain('may keep earlier messages');
    expect(screen.getByText('said here')).toBeTruthy();
  });

  it('says nothing about an agent that has them all, or does not know of any of this', async () => {
    await open({ texts: ['a'], earlier: undefined });
    await screen.findByText('a', undefined, { timeout: 5_000 });
    expect(screen.queryByTestId('chat-missing-history')).toBeNull();
  });

  it('shows them when the agent is back, without the chat being opened again', async () => {
    await open({ texts: ['here'], earlier: 'WithInstalledAgent' });
    await note();
    agent = { texts: ['before', 'here'], earlier: 'AllHere' };
    act((): void => { agentMode.set('loopback'); keptHistory.set({ ...NOTHING_KEPT }); });
    expect(await screen.findByText('before', undefined, { timeout: 5_000 })).toBeTruthy();
    await noNote();
  });

  it('reads the conversation again when its agent took some in: what was deleted there goes, what just arrived stays', async () => {
    await open({ texts: ['kept', 'deleted there'], earlier: 'AllHere' });
    await screen.findByText('deleted there', undefined, { timeout: 5_000 });
    agent = { texts: ['said there', 'kept'], earlier: 'AllHere' };
    act((): void => eventEmitter.emit(HISTORY_CHANGED, { peerCid: PEER + 1n }));
    await settle();
    expect(screen.getByText('deleted there')).toBeTruthy();
    const event = (seq: bigint, over: Record<string, unknown>): void => eventEmitter.emit('websocket-message', { ConversationEvent: {
      cid: OWN, peer_cid: PEER, seq, message: null, message_id: null, metadata: null, account_username: 'me', peer_username: 'Josef', preview: '', request_id: null, ...over,
    } });
    act((): void => {
      event(1n, { kind: 'Merged' });
      event(2n, { kind: 'Appended', message: { id: 'new', content: 'just arrived', sender_cid: PEER, recipient_cid: OWN, timestamp: 9_000, index: 9, status: 'delivered', message_type: 'text' } });
    });
    await screen.findByText('said there', undefined, { timeout: 5_000 });
    await settle();
    expect(screen.queryByText('deleted there')).toBeNull();
    expect(screen.getByText('kept')).toBeTruthy();
    expect(screen.getByText('just arrived')).toBeTruthy();
  });

  it('says nothing more once the chat was cleared', async () => {
    await open({ texts: [], earlier: 'WithInstalledAgent' });
    await note();
    act((): void => eventEmitter.emit('p2p:conversation-cleared', { peerCid: PEER }));
    await noNote();
    expect(await screen.findByText(/no messages yet/i)).toBeTruthy();
  });
});

describe('a chat whose messages an installed agent cannot take', () => {
  const kept: KeptHistory = { until: 'agent-updated', conversations: [{ cid: OWN, peer_cid: PEER }] };

  it('says they are in this browser until the agent is updated', async () => {
    agentMode.set('loopback');
    keptHistory.set(kept);
    await open({ texts: ['at the agent'], earlier: undefined });
    expect((await note()).textContent).toContain('when the Citadel Agent is updated');
  });

  it('says nothing once the page is on the agent that has them', async () => {
    keptHistory.set(kept);
    await open({ texts: ['in this browser'], earlier: 'AllHere' });
    await screen.findByText('in this browser', undefined, { timeout: 5_000 });
    expect(screen.queryByTestId('chat-missing-history')).toBeNull();
  });

  it('says nothing in a chat it has nothing of', async () => {
    agentMode.set('loopback');
    keptHistory.set({ ...kept, conversations: [{ cid: OWN, peer_cid: PEER + 1n }, { cid: OWN + 1n, peer_cid: PEER }] });
    await open({ texts: ['at the agent'], earlier: undefined });
    await screen.findByText('at the agent', undefined, { timeout: 5_000 });
    expect(screen.queryByTestId('chat-missing-history')).toBeNull();
  });
});

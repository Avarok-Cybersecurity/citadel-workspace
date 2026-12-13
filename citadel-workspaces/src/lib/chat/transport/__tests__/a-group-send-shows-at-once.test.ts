/**
 * A peer group's message and a channel's are on screen at Send, and settle in place.
 *
 * A peer group showed nothing until the agent answered the send: the composer cleared and the
 * conversation stayed still for the round trip. Its bubble now carries the message id the members
 * get, so its own copy in the transcript settles it by that id. A channel already drew its bubble;
 * a refused one can now be edited or deleted while it waits, as a direct message can.
 *
 * MOCKS, and why: the peer group's port is a recording double whose send the test answers (its real
 * one opens the agent's socket); its own copy reaches the transcript through the real delivery. The
 * channel runs over the channel-server double (only the socket is replaced).
 */
import { memoryTabMemory } from '@/lib/chat/tab-memory/__tests__/doubles/memory-tab-memory';
import { memoryRecentStore } from '@/lib/chat/recent/__tests__/doubles/memory-recent-store';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { groupMessagingManager } from '@/lib/group-messaging-manager';
import { deliverPeerGroupMessage } from '@/lib/group-conversations/peer-group-delivery';
import { createValueStore } from '@/lib/value-store';
import type { GroupRestriction } from '@/components/chat/group-restriction';
import { channelServer } from './doubles/channel-server';
import { createNodeTransport } from '../node-transport';
import { browserClock } from '@/lib/browser-clock';
import type { RosterEntry } from '../read-receipts';
import { nodeChatIO } from '../node-chat-io';
import { nodeOpeningPorts } from '@/components/p2p/chat-document/use-chat-documents';
import { createPeerGroupTransport } from '../peer-group-transport';
import { groupLog } from '../group-log';
import type { PeerGroupChatIO } from '../peer-group-chat-io';
import type { ChatMessage, ChatSelf, ChatTransport, HistoryEvent, TextSend } from '../chat-transport';
import { countedLocalSendIds } from './doubles/counted-local-send-ids';

vi.mock('@/lib/workspace-service', async () => ({
  default: (await import('./doubles/channel-server')).channelServer.service,
}));

const CHANNEL: string = 'c0ffee00-0000-4000-8000-000000000003';
const GROUP: string = '7:43';
const SELF: ChatSelf = { cid: 7n, username: 'ada', displayName: 'Ada' };
const gate = (): ReturnType<typeof createValueStore<GroupRestriction>> => createValueStore<GroupRestriction>('test-gate', 'allowed');
const text = (content: string): TextSend => ({ content, messageType: 'text', reply_to: null, card: null, onRecorded: (): void => undefined });
const flush = (): Promise<void> => new Promise<void>((resolve): void => { setTimeout(resolve, 0); });

interface Send { readonly id: string; readonly content: string; resolve(): void; reject(e: Error): void }

function peerGroup(sends: Send[]): ChatTransport {
  const none = async (): Promise<void> => undefined;
  const io: PeerGroupChatIO = {
    log: groupLog(GROUP), restore: none,
    send: (id: string, content: string): Promise<void> => new Promise<void>((resolve, reject): void => { sends.push({ id, content, resolve, reject }); }),
    react: none, share: none, markRead: (): void => undefined, focus: (): (() => void) => (): void => undefined,
    members: (): [] => [], subscribeMembers: (): (() => void) => (): void => undefined,
    reads: { cursors: (): ReadonlyMap<string, string> => new Map(), subscribe: (): (() => void) => (): void => undefined },
    sendRead: none, privacy: () => ({ sendReadReceipts: false }), holdsForAway: (): boolean => false,
    transfers: { acceptTransfer: none, declineTransfer: none, cancelTransfer: none },
  };
  return createPeerGroupTransport({ groupId: GROUP, groupName: 'Friends', self: SELF, sendGate: gate(), io, clock: browserClock, ...countedLocalSendIds() });
}

function node(): ChatTransport {
  return createNodeTransport({ channelId: CHANNEL, nodeId: 'node-1', channelName: 'Design', self: SELF, sendGate: gate(), io: nodeChatIO(CHANNEL, 'node-1'),
    mintLocalId: countedLocalSendIds().mintId, now: (): number => 1,
    recent: memoryRecentStore((): number => 1), tabMemory: memoryTabMemory(), opening: nodeOpeningPorts('node-1', (): boolean => false),
    roster: createValueStore<readonly RosterEntry[] | null>('test-roster', null), clock: browserClock });
}

function heard(transport: ChatTransport): HistoryEvent[] {
  const events: HistoryEvent[] = [];
  transport.history.subscribe((event: HistoryEvent): void => { events.push(event); });
  return events;
}

beforeEach((): void => { groupMessagingManager.clearAll(); channelServer.reset(CHANNEL, 'ada', []); });

describe('a peer group message', () => {
  it('is drawn at Send under the id it goes out with, before the agent answers', async () => {
    const sends: Send[] = [];
    const transport: ChatTransport = peerGroup(sends);
    const events: HistoryEvent[] = heard(transport);
    await transport.send.text(text('Who is in?'));
    expect(events[0]).toMatchObject({ kind: 'arrived', message: { id: 'local-1', content: 'Who is in?', status: 'pending' } });
    expect(sends.map((s: Send): string => s.id)).toEqual(['local-1']);
  });

  it('settles in place when its own copy reaches the transcript, once', async () => {
    const sends: Send[] = [];
    const transport: ChatTransport = peerGroup(sends);
    const events: HistoryEvent[] = heard(transport);
    await transport.send.text(text('Me!'));
    sends[0].resolve();
    deliverPeerGroupMessage({ groupId: GROUP, messageId: 'local-1', senderId: '7', senderName: 'You', content: 'Me!', timestamp: 2_000 });
    await flush();
    expect(events.slice(1)).toEqual([expect.objectContaining({ kind: 'replaced', localId: 'local-1', message: expect.objectContaining({ id: 'local-1', status: 'sent' }) })]);
  });

  it('when refused, says so and goes again with Retry under the same id, which the members dedupe', async () => {
    const sends: Send[] = [];
    const transport: ChatTransport = peerGroup(sends);
    const events: HistoryEvent[] = heard(transport);
    await transport.send.text(text('again'));
    sends[0].reject(new Error('Not connected to server'));
    await flush();
    expect(events.at(-1)).toMatchObject({ kind: 'updated', message: { id: 'local-1', status: 'failed' } });
    await transport.send.retry('local-1');
    expect(sends.map((s: Send): string => `${s.id}:${s.content}`)).toEqual(['local-1:again', 'local-1:again']);
    expect(events.at(-1)).toMatchObject({ kind: 'updated', message: { id: 'local-1', status: 'pending' } });
  });
});

describe('a refused channel message', () => {
  it('is sent again with new words when edited, and leaves when deleted, without the server being asked to change it', async () => {
    const transport: ChatTransport = node();
    const events: HistoryEvent[] = heard(transport);
    channelServer.nextSend = { kind: 'refuse', reason: 'Please slow down' };
    await transport.send.text(text('typo'));
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ kind: 'updated', message: { status: 'failed', error: 'Please slow down' } }));
    const local: ChatMessage = (events[0] as Extract<HistoryEvent, { kind: 'arrived' }>).message;

    channelServer.nextSend = { kind: 'refuse', reason: 'Please slow down' };
    await transport.send.revise?.edit(local.id, 'fixed');
    expect(events.at(-1)).toMatchObject({ kind: 'updated', message: { id: local.id, status: 'pending', content: 'fixed' } });
    await vi.waitFor(() => expect(events.at(-1)).toMatchObject({ kind: 'updated', message: { id: local.id, status: 'failed' } }));

    await transport.send.revise?.remove(local.id);
    expect(events.at(-1)).toEqual({ kind: 'removed', messageId: local.id });
    const kinds: string[] = channelServer.requests.map((r) => Object.keys(r)[0]);
    expect(kinds.filter((k: string): boolean => k !== 'SendGroupMessage' && k !== 'GetGroupMessages')).toEqual([]);
  });
});

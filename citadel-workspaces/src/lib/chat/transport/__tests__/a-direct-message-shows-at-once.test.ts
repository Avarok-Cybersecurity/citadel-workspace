/**
 * A direct message is in the conversation the moment it is sent, and becomes the stored copy in place.
 *
 * It used to appear only when the agent announced the stored copy, after the messenger's own
 * preparation (connected? CheckState): the text sat in the composer for seconds. Runs the real
 * `peerLocalSends` under the real pane subscription (useP2PMessages-subscriptions), applying what it
 * hands to setMessages to one list, so what is asserted is what the pane would render. Replaced:
 * the messenger's send (a deferred per call, so each answer comes when the test says), the stored
 * history (a listener the test calls, as peerHistory hears the messenger) and `p2p:message-sent`.
 */
import { describe, it, expect } from 'vitest';
import { subscribeToConversationEvents } from '@/components/p2p/hooks/useP2PMessages-subscriptions';
import type { MessageSent } from '@/lib/agent-conversations/conversation-events';
import type { SendMessageOptions } from '@/lib/p2p/message-sender-types';
import type { P2PMessage } from '@/lib/p2p/p2p-types';
import { peerLocalSends, type PeerLocalSends } from '../peer-local-sends';
import { countedLocalSendIds } from './doubles/counted-local-send-ids';
import type { ChatMessage, ChatTransport, HistoryEvent, HistoryPort, TextSend } from '../chat-transport';

type Updater = (prev: ChatMessage[]) => ChatMessage[];
const BOB: bigint = 42n;
const ME: bigint = 7n;

interface Call { readonly content: string; readonly options: SendMessageOptions; resolve(m: P2PMessage): void; reject(e: Error): void }

function world(): { chat: PeerLocalSends; calls: Call[]; list: () => ChatMessage[]; stored: (m: P2PMessage) => void; sent: (s: MessageSent) => void; send: (text: string) => Promise<void> } {
  const calls: Call[] = [];
  let storedListener: ((event: HistoryEvent) => void) | null = null;
  const sentListeners: Set<(s: MessageSent) => void> = new Set();
  const base: HistoryPort = {
    loadLatest: async () => ({ messages: [], older: null }), loadOlder: async () => ({ messages: [], older: null }), cached: () => [],
    subscribe: (listener: (event: HistoryEvent) => void): (() => void) => { storedListener = listener; return (): void => { storedListener = null; }; },
    markRead: async () => undefined, focus: () => () => undefined, clearNotices: () => undefined,
  };
  const stamp = (m: P2PMessage): ChatMessage => ({ ...m, author: { own: m.sender_cid === ME, name: 'Me', username: null }, share: null });
  const chat: PeerLocalSends = peerLocalSends(base, {
    peerCid: BOB, self: { cid: ME, username: 'me', displayName: 'Me' }, place: () => null,
    send: (_to: bigint, content: string, options: SendMessageOptions): Promise<P2PMessage> =>
      new Promise<P2PMessage>((resolve, reject): void => { calls.push({ content, options, resolve, reject }); }),
    onSent: (listener: (s: MessageSent) => void): (() => void) => { sentListeners.add(listener); return (): void => { sentListeners.delete(listener); }; },
    stamp,
    stored: { revise: null, react: null, retry: async (): Promise<void> => { throw new Error('not a stored retry'); } },
    ...countedLocalSendIds(),
  });
  let rendered: ChatMessage[] = [];
  subscribeToConversationEvents({
    transport: { history: chat.history, status: null } as unknown as ChatTransport,
    activeTabIdRef: { current: 'messages' }, pinnedRef: { current: true }, onUnreadMessage: (): void => undefined,
    setMessages: ((next: Updater): void => { rendered = next(rendered); }) as never,
    setMissing: ((): void => undefined) as never, onHistoryChanged: (): void => undefined, setTyping: ((): void => undefined) as never,
    setIsConnected: ((): void => undefined) as never, setPeerPresence: ((): void => undefined) as never, setIsRegistered: ((): void => undefined) as never,
  });
  const text = (content: string): TextSend => ({ content, messageType: 'text', reply_to: null, card: null, onRecorded: (): void => undefined });
  return {
    chat, calls, list: () => rendered,
    // As the agent's Appended event reaches the window: `p2p:message-sent` first, then the announcement.
    stored: (m: P2PMessage): void => storedListener?.({ kind: 'arrived', message: stamp(m), incoming: false }),
    sent: (s: MessageSent): void => { for (const l of [...sentListeners]) l(s); },
    send: (content: string): Promise<void> => chat.send.text(text(content)),
  };
}

type World = ReturnType<typeof world>;

const storedCopy = (id: string, content: string, status: P2PMessage['status'] = 'pending'): P2PMessage =>
  ({ id, content, sender_cid: ME, recipient_cid: BOB, timestamp: 5_000, index: 1, status, message_type: 'text' });
const flush = (): Promise<void> => new Promise<void>((resolve): void => { setTimeout(resolve, 0); });
const view = (list: readonly ChatMessage[]): string[] => list.map((m: ChatMessage): string => `${m.renderKey ?? m.id}:${m.content}:${m.status}`);

describe('a direct message', () => {
  it('is drawn pending at Send, before the agent is asked anything', async () => {
    const w: World = world();
    let recorded: boolean = false;
    const sending: Promise<void> = w.chat.send.text({ content: 'hi', messageType: 'text', reply_to: null, card: null, onRecorded: () => { recorded = true; } });
    expect(recorded).toBe(true);
    expect(view(w.list())).toEqual(['local-1:hi:pending']);
    await sending;
    await flush();
    expect(w.calls).toHaveLength(1);
  });

  it('becomes the stored copy in place, then moves through sent and delivered, with no second bubble', async () => {
    const w: World = world();
    await w.send('hi');
    await flush();
    const requestId: string | undefined = w.calls[0].options.requestId;
    expect(requestId).toBe('local-2');
    w.sent({ peerCid: BOB, message: storedCopy('s1', 'hi'), requestId });
    w.stored(storedCopy('s1', 'hi'));
    expect(view(w.list())).toEqual(['local-1:hi:pending']);
    expect(w.list()[0].id).toBe('s1');
    w.calls[0].resolve(storedCopy('s1', 'hi', 'sent'));
    await flush();
    expect(w.list()).toHaveLength(1);
  });

  it('settles from the answer when it beats the announcement, and the announcement then adds nothing', async () => {
    const w: World = world();
    await w.send('hi');
    await flush();
    w.calls[0].resolve(storedCopy('s1', 'hi', 'sent'));
    await flush();
    expect(view(w.list())).toEqual(['local-1:hi:sent']);
    w.sent({ peerCid: BOB, message: storedCopy('s1', 'hi'), requestId: w.calls[0].options.requestId });
    w.stored(storedCopy('s1', 'hi'));
    expect(view(w.list())).toEqual(['local-1:hi:sent']);
  });

  it('ignores a stored send another window asked for', async () => {
    const w: World = world();
    await w.send('mine');
    await flush();
    w.sent({ peerCid: BOB, message: storedCopy('s9', 'theirs'), requestId: 'another-window' });
    w.stored(storedCopy('s9', 'theirs'));
    expect(view(w.list())).toEqual(['local-1:mine:pending', 's9:theirs:pending']);
  });

  it('reaches the agent in the order typed, each after the one before it is stored', async () => {
    const w: World = world();
    await w.send('one');
    await w.send('two');
    await w.send('three');
    await flush();
    expect(w.calls.map((c: Call): string => c.content)).toEqual(['one']);
    w.calls[0].options.onOptimisticAppend?.();
    await flush();
    expect(w.calls.map((c: Call): string => c.content)).toEqual(['one', 'two']);
    w.calls[1].reject(new Error('refused'));
    await flush();
    expect(w.calls.map((c: Call): string => c.content)).toEqual(['one', 'two', 'three']);
    // Answers out of order move nothing: the list is as typed.
    w.calls[2].resolve({ ...storedCopy('s3', 'three', 'sent'), timestamp: 4_000 });
    w.calls[0].resolve(storedCopy('s1', 'one', 'sent'));
    await flush();
    expect(view(w.list())).toEqual(['local-1:one:sent', 'local-3:two:failed', 'local-5:three:sent']);
  });

  it('when refused, stays failed with the reason, and Retry sends the same words under a new request', async () => {
    const w: World = world();
    await w.send('see you');
    await flush();
    w.calls[0].reject(new Error('Permission denied: SendMessages required'));
    await flush();
    expect(w.list()[0]).toMatchObject({ id: 'local-1', status: 'failed', error: 'Permission denied: SendMessages required' });
    await w.chat.send.retry('local-1');
    await flush();
    expect(view(w.list())).toEqual(['local-1:see you:pending']);
    expect(w.calls[1]).toMatchObject({ content: 'see you', options: { requestId: 'local-3' } });
    w.calls[1].resolve(storedCopy('s1', 'see you', 'sent'));
    await flush();
    expect(view(w.list())).toEqual(['local-1:see you:sent']);
    await expect(w.chat.send.retry('s1')).rejects.toThrow('not a stored retry');
  });

  it('settles once when the answer and the announcement both arrive', async () => {
    const w: World = world();
    const replaced: HistoryEvent[] = [];
    w.chat.history.subscribe((e: HistoryEvent): void => { if (e.kind === 'replaced') replaced.push(e); });
    await w.send('hi');
    await flush();
    w.sent({ peerCid: BOB, message: storedCopy('s1', 'hi'), requestId: w.calls[0].options.requestId });
    w.calls[0].resolve(storedCopy('s1', 'hi', 'sent'));
    await flush();
    expect(replaced).toHaveLength(1);
  });
});

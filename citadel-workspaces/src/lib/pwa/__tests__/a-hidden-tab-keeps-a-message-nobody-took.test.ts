/**
 * A tab in the background with a newer build out reloads itself after a minute, and a message this
 * page alone holds stops it: one the agent refused, and one still waiting for an agent.
 *
 * The send is the direct chat's own (peer-local-sends), over the real reload check and the real
 * auto-reload; replaced are the messenger's send, which the test answers, and the tab's clock.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { peerLocalSends, type PeerLocalSends } from '@/lib/chat/transport/peer-local-sends';
import type { ChatMessage, HistoryPort } from '@/lib/chat/transport/chat-transport';
import type { P2PMessage } from '@/lib/p2p/p2p-types';
import { countedLocalSendIds } from '@/lib/chat/transport/__tests__/doubles/counted-local-send-ids';
import { onReloadSafe, reloadIsSafe } from '../reload-safety';
import { startStaleAutoReload } from '../stale-auto-reload';

const MINUTE: number = 60_000;
const stored: P2PMessage = { id: 'm1', content: 'hello', sender_cid: 7n, recipient_cid: 42n, timestamp: 1, index: 1, status: 'pending', message_type: 'text' };

function chatWith(send: () => Promise<P2PMessage>): PeerLocalSends {
  const base: HistoryPort = {
    loadLatest: async () => ({ messages: [], older: null }), loadOlder: async () => ({ messages: [], older: null }), cached: () => [],
    subscribe: () => () => undefined, markRead: async () => undefined, focus: () => () => undefined, clearNotices: () => undefined,
  };
  return peerLocalSends(base, {
    peerCid: 42n, self: { cid: 7n, username: 'me', displayName: 'Me' },
    place: () => ({ cid: 7n, server: 'one.example', conversationKey: '42', chatName: 'Bob', path: '/messages?channel=42' }),
    send, onSent: () => () => undefined,
    stamp: (m: P2PMessage): ChatMessage => ({ ...m, author: { own: true, name: 'Me', username: null }, share: null }),
    stored: { revise: { edit: async (): Promise<void> => undefined, remove: async (): Promise<void> => undefined }, react: null, retry: async (): Promise<void> => undefined }, ...countedLocalSendIds(),
  });
}

let reloads: number;
let stop: () => void;

function aStaleHiddenTab(): void {
  reloads = 0;
  stop = startStaleAutoReload({
    hiddenForMs: MINUTE, now: (): number => Date.now(), isHidden: (): boolean => true, onVisibilityChange: (): (() => void) => (): void => undefined,
    isStale: (): boolean => true, onStaleChange: (): (() => void) => (): void => undefined, reloadIsSafe, onReloadSafe,
    schedule: (fn: () => void, ms: number): (() => void) => { const t: ReturnType<typeof setTimeout> = setTimeout(fn, ms); return (): void => clearTimeout(t); },
    install: async (): Promise<boolean> => true, reload: (): void => { reloads += 1; },
  });
}

const write = (chat: PeerLocalSends): Promise<void> =>
  chat.send.text({ content: 'hello', messageType: 'text', reply_to: null, card: null, onRecorded: (): void => undefined });

beforeEach((): void => { vi.useFakeTimers(); });
afterEach((): void => { stop(); vi.useRealTimers(); });

describe('a hidden tab with a newer build out', () => {
  it('stays for a message the agent refused, until the person deletes it', async () => {
    const chat: PeerLocalSends = chatWith(() => Promise.reject(new Error('refused')));
    await write(chat);
    await vi.advanceTimersByTimeAsync(0);
    aStaleHiddenTab();
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(reloads).toBe(0);
    await chat.send.revise?.remove(chat.history.cached()[0].id);
    await vi.advanceTimersByTimeAsync(0);
    expect(reloads).toBe(1);
  });

  it('stays for a message still waiting for an agent, and reloads once one has it', async () => {
    let answer: (m: P2PMessage) => void = (): void => undefined;
    const chat: PeerLocalSends = chatWith(() => new Promise<P2PMessage>((resolve): void => { answer = resolve; }));
    await write(chat);
    await vi.advanceTimersByTimeAsync(0);
    aStaleHiddenTab();
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(reloads).toBe(0);
    answer(stored);
    await vi.advanceTimersByTimeAsync(0);
    expect(reloads).toBe(1);
  });
});

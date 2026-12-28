/**
 * A message no agent has taken goes through a reload the app makes, and comes back to the chat and
 * the account it was written in, as not sent. Real registry, handoff and transport; jsdom's
 * sessionStorage; the messenger's send is the test's.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { peerLocalSends, type PeerLocalSends } from '../transport/peer-local-sends';
import type { ChatMessage, HistoryEvent, HistoryPort } from '../transport/chat-transport';
import type { P2PMessage } from '@/lib/p2p/p2p-types';
import { reloadIsSafe } from '@/lib/pwa/reload-safety';
import { askBeforeLeavingUnsent } from '../ask-before-leaving';
import { restoreHandedOffDrafts, reloadKeepsText, reloadPage, stashForReload } from '../draft-handoff';
import { UNSENT_HANDOFF_KEY } from '../chat-carry';
import { clearUnsentForTests, failUnsent, holdUnsent, ORDINARY_SEND_MS, releaseUnsent, unsentMessages, type UnsentMessage, type UnsentPlace } from '../unsent-messages';

const BOB: bigint = 42n;
const at = (cid: bigint, server: string = 'one.example'): UnsentPlace => ({ cid, server, conversationKey: '42', chatName: 'Bob', path: '/messages?channel=42' });
const hold = (id: string, place: UnsentPlace | null, timestamp: number = 5): void =>
  holdUnsent({ id, place, timestamp, content: `text of ${id}`, messageType: 'text', reply_to: null, card: null });

/** The reload: memory goes, and the next load restores before any chat is drawn. */
function reload(): void {
  expect(stashForReload(window.sessionStorage)).toBe(true);
  const carried: string | null = window.sessionStorage.getItem(UNSENT_HANDOFF_KEY);
  clearUnsentForTests();
  if (carried !== null) window.sessionStorage.setItem(UNSENT_HANDOFF_KEY, carried);
  restoreHandedOffDrafts(window.sessionStorage);
}

interface Chat { readonly sends: PeerLocalSends; readonly asked: string[]; readonly events: HistoryEvent[]; readonly shown: () => string[] }

function chat(place: UnsentPlace, answer: () => Promise<P2PMessage> = (): Promise<P2PMessage> => new Promise<P2PMessage>(() => undefined)): Chat {
  const asked: string[] = [];
  const events: HistoryEvent[] = [];
  let minted: number = 0;
  const base: HistoryPort = {
    loadLatest: async () => ({ messages: [], older: null }), loadOlder: async () => ({ messages: [], older: null }), cached: () => [],
    subscribe: () => () => undefined, markRead: async () => undefined, focus: () => () => undefined, clearNotices: () => undefined,
  };
  const sends: PeerLocalSends = peerLocalSends(base, {
    peerCid: BOB, self: { cid: place.cid, username: 'me', displayName: 'Me' }, place: (): UnsentPlace => place,
    send: (_to: bigint, content: string): Promise<P2PMessage> => { asked.push(content); return answer(); },
    onSent: () => () => undefined, stamp: (m: P2PMessage): ChatMessage => ({ ...m, author: { own: true, name: 'Me', username: null }, share: null }),
    stored: { revise: { edit: async () => undefined, remove: async () => undefined }, react: null, retry: async () => undefined },
    mintId: (): string => { minted += 1; return `${place.cid}-${place.server}-${minted}`; }, now: (): number => 5,
  });
  sends.history.subscribe((e: HistoryEvent): void => { events.push(e); });
  return { sends, asked, events, shown: () => sends.history.cached().map((m: ChatMessage): string => `${m.content}: ${m.status}: ${m.unconfirmed === true ? 'may have gone' : m.error}`) };
}

beforeEach((): void => { clearUnsentForTests(); window.sessionStorage.clear(); });
afterEach((): void => { clearUnsentForTests(); vi.useRealTimers(); });

describe('an unsent message across a reload', () => {
  it('comes back refused, with its reason, is not sent by itself, and leaves the storage', async () => {
    hold('a', at(7n));
    failUnsent('a', 'Please slow down');
    reload();
    const bob: Chat = chat(at(7n));
    await bob.sends.history.loadLatest();
    expect(bob.shown()).toEqual(['text of a: failed: Please slow down']);
    expect(bob.asked).toEqual([]);
    expect(window.sessionStorage.getItem(UNSENT_HANDOFF_KEY)).toBeNull();
    expect(reloadIsSafe()).toBe(false);
  });

  it('is said to be possibly sent where its answer was cut off', () => {
    hold('a', at(7n));
    reload();
    const bob: Chat = chat(at(7n));
    expect(bob.shown()).toEqual(['text of a: failed: may have gone']);
    expect(bob.sends.history.cached()[0].unconfirmed).toBe(true);
  });

  it('is shown to its own account only, of the same cid on another workspace as well', () => {
    hold('mine', at(7n));
    hold('theirs', at(8n));
    reload();
    expect(chat(at(7n)).shown()).toEqual([`text of mine: failed: may have gone`]);
    expect(chat(at(8n)).shown()).toEqual([`text of theirs: failed: may have gone`]);
    expect(chat(at(7n, 'two.example')).shown()).toEqual([]);
  });

  it('is not brought back once it was sent while the page was still going, and the others are', () => {
    hold('a', at(7n));
    hold('b', at(7n));
    vi.useFakeTimers();
    // jsdom only logs the reload, so the page runs on, as one does until the new page answers.
    reloadPage();
    releaseUnsent('a');
    window.dispatchEvent(new Event('pagehide'));
    vi.runAllTimers();
    clearUnsentForTests();
    restoreHandedOffDrafts(window.sessionStorage);
    expect(unsentMessages.get().map((m: UnsentMessage): string => m.id)).toEqual(['b']);
  });

  it('cannot be promised without storage, or without an account to give it back to', () => {
    hold('a', null);
    expect(reloadKeepsText(window.sessionStorage)).toBe(false);
    clearUnsentForTests();
    expect(reloadKeepsText(null)).toBe(true);
    hold('b', at(7n));
    expect(reloadKeepsText(null)).toBe(false);
    expect(reloadKeepsText(window.sessionStorage)).toBe(true);
    expect(window.sessionStorage.getItem(UNSENT_HANDOFF_KEY)).toBeNull();
  });

  it('is gone everywhere once deleted', async () => {
    hold('a', at(7n));
    failUnsent('a', 'refused');
    const bob: Chat = chat(at(7n));
    expect(bob.shown()).toHaveLength(1);
    await bob.sends.send.revise?.remove('a');
    expect(bob.shown()).toEqual([]);
    expect(unsentMessages.get()).toEqual([]);
    expect(reloadIsSafe()).toBe(true);
  });
});

describe('a message refused after its chat was closed', () => {
  it('is shown by the chat when it is opened again, and by one already open', async () => {
    let refuse: (e: Error) => void = (): void => undefined;
    const first: Chat = chat(at(7n), () => new Promise<P2PMessage>((_, reject): void => { refuse = reject; }));
    await first.sends.send.text({ content: 'hello', messageType: 'text', reply_to: null, card: null, onRecorded: () => undefined });
    await Promise.resolve();
    const second: Chat = chat(at(7n, 'one.example'));
    expect(second.shown()).toEqual([]);
    refuse(new Error('Please slow down'));
    await vi.waitFor((): void => expect(second.events).toHaveLength(1));
    expect(second.shown()).toEqual(['hello: failed: Please slow down']);
  });

  it('is sent once when two views of the chat both offer Retry', async () => {
    hold('a', at(7n));
    failUnsent('a', 'refused');
    const [one, two]: [Chat, Chat] = [chat(at(7n)), chat(at(7n))];
    expect([one.shown().length, two.shown().length]).toEqual([1, 1]);
    await one.sends.send.retry('a');
    await two.sends.send.retry('a');
    await vi.waitFor((): void => expect(one.asked).toEqual(['text of a']));
    expect(two.asked).toEqual([]);
    expect(two.shown()).toEqual([]);
  });
});

describe('the browser\'s own question', () => {
  const asks = (page: EventTarget): boolean => {
    const event: Event = new Event('beforeunload', { cancelable: true });
    page.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it('is not asked during an ordinary send, is after three seconds, and not once it went', () => {
    vi.useFakeTimers();
    const page: EventTarget = new EventTarget();
    const stop: () => void = askBeforeLeavingUnsent(page as unknown as Window);
    expect(asks(page)).toBe(false);
    hold('a', at(7n), Date.now());
    failUnsent('a', 'refused');
    vi.advanceTimersByTime(ORDINARY_SEND_MS - 1);
    expect(asks(page)).toBe(false);
    vi.advanceTimersByTime(1);
    expect(asks(page)).toBe(true);
    releaseUnsent('a');
    expect(asks(page)).toBe(false);
    stop();
  });
});

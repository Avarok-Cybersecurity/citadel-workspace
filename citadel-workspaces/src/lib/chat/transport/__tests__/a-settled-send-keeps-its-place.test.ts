/**
 * The bubble drawn at Send is the bubble the stored copy becomes: same place, same React key.
 *
 * A remount (a new key) replays the bubble's entrance and drops its focus; a re-sort moves quick
 * sends whose stored times differ from the times they were drawn with. Pure functions, no doubles.
 */
import { describe, it, expect } from 'vitest';
import { appended, renderKeyOf, replaced } from '../reconcile-list';
import type { ChatMessage } from '../chat-transport';

const msg = (id: string, timestamp: number, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id, content: id, timestamp, index: 0, status: 'pending', message_type: 'text',
  author: { own: true, name: 'Me', username: null }, share: null, ...extra,
});
const ids = (list: readonly ChatMessage[]): string[] => list.map((m: ChatMessage): string => m.id);

describe('an arrival', () => {
  it('goes after the last message no newer than it, and moves nothing already shown', () => {
    // b's stored time is later than c's drawn time: they stay as the reader saw them.
    const shown: ChatMessage[] = [msg('a', 1), msg('b', 9), msg('c', 3)];
    expect(ids(appended(shown, msg('d', 10)))).toEqual(['a', 'b', 'c', 'd']);
    expect(ids(appended(shown, msg('e', 5)))).toEqual(['a', 'b', 'c', 'e']);
    expect(ids(appended(shown, msg('f', 0)))).toEqual(['f', 'a', 'b', 'c']);
  });

  it('is one message once, and keeps the array when it is already shown', () => {
    const shown: ChatMessage[] = [msg('a', 1)];
    expect(appended(shown, msg('a', 1, { status: 'sent' }))).toBe(shown);
  });
});

describe('the stored copy of a send', () => {
  it('takes the local bubble\'s place and key', () => {
    const shown: ChatMessage[] = [msg('local-1', 5), msg('peer', 6, { author: { own: false, name: 'Bob', username: 'bob' } })];
    const next: ChatMessage[] = replaced(shown, 'local-1', msg('stored-1', 7, { status: 'sent' }));
    expect(ids(next)).toEqual(['stored-1', 'peer']);
    expect(next[0]).toMatchObject({ status: 'sent', renderKey: 'local-1' });
    expect(renderKeyOf(next[0])).toBe('local-1');
    expect(renderKeyOf(next[1])).toBe('peer');
  });

  it('settles in place when the sender minted the id itself (a peer group)', () => {
    const next: ChatMessage[] = replaced([msg('m1', 5), msg('m2', 6)], 'm1', msg('m1', 8, { status: 'sent' }));
    expect(ids(next)).toEqual(['m1', 'm2']);
    expect(next[0]).toMatchObject({ status: 'sent', renderKey: 'm1' });
  });

  it('folds a copy already shown elsewhere into the bubble, keeping what that copy learnt since', () => {
    const shown: ChatMessage[] = [msg('local-1', 5), msg('other', 6), msg('stored-1', 7, { status: 'delivered' })];
    const next: ChatMessage[] = replaced(shown, 'local-1', msg('stored-1', 7, { status: 'sent' }));
    expect(ids(next)).toEqual(['stored-1', 'other']);
    expect(next[0]).toMatchObject({ status: 'delivered', renderKey: 'local-1' });
  });

  it('keeps the first key through a second settlement', () => {
    const once: ChatMessage[] = replaced([msg('local-1', 5)], 'local-1', msg('stored-1', 7));
    expect(renderKeyOf(replaced(once, 'stored-1', msg('stored-1', 7, { status: 'read' }))[0])).toBe('local-1');
  });

  it('is appended when no local bubble is shown (another tab, or a reload since)', () => {
    expect(ids(replaced([msg('a', 1)], 'local-9', msg('stored-9', 2)))).toEqual(['a', 'stored-9']);
  });
});

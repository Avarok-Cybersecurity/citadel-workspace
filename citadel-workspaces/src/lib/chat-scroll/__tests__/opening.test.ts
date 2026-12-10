/**
 * Where a chat opens: at the first message the reader has not read, or at the newest.
 */
import { describe, it, expect } from 'vitest';
import { advancedMark, openingFor, type OpeningMessage, type ReadMark } from '../opening';

const theirs = (id: string, timestamp: number, status: string = 'sent'): OpeningMessage => ({ id, timestamp, own: false, system: false, status });
const mine = (id: string, timestamp: number): OpeningMessage => ({ id, timestamp, own: true, system: false, status: 'read' });
const notice = (id: string, timestamp: number): OpeningMessage => ({ id, timestamp, own: false, system: true, status: 'sent' });
const mark = (messageId: string, at: number): ReadMark => ({ messageId, at });

const THREAD: OpeningMessage[] = [theirs('a', 1), mine('b', 2), theirs('c', 3), theirs('d', 4), theirs('e', 5)];

describe('a chat with a read mark', () => {
  it('opens at the first message after the mark, counting those after it', () => {
    expect(openingFor(THREAD, mark('c', 3))).toEqual({ kind: 'unread', firstUnreadId: 'd', count: 2 });
  });

  it('opens at the newest when the mark is the newest message', () => {
    expect(openingFor(THREAD, mark('e', 5))).toEqual({ kind: 'latest' });
  });

  it('judges by time when the marked message is not loaded', () => {
    expect(openingFor(THREAD, mark('gone', 3.5))).toEqual({ kind: 'unread', firstUnreadId: 'd', count: 2 });
  });

  it("counts nothing before the reader's own latest message: replying is having read", () => {
    expect(openingFor(THREAD, mark('a', 1))).toEqual({ kind: 'unread', firstUnreadId: 'c', count: 3 });
    expect(openingFor([...THREAD, mine('f', 6)], mark('a', 1))).toEqual({ kind: 'latest' });
  });

  it('never lands on a system line, nor counts one', () => {
    const withNotice: OpeningMessage[] = [theirs('a', 1), notice('n', 2), theirs('c', 3)];
    expect(openingFor(withNotice, mark('a', 1))).toEqual({ kind: 'unread', firstUnreadId: 'c', count: 1 });
  });
});

describe('a chat never opened on this device', () => {
  it("opens at the transport's first delivered-but-unread message", () => {
    const peer: OpeningMessage[] = [theirs('a', 1, 'read'), theirs('b', 2, 'delivered'), theirs('c', 3, 'delivered')];
    expect(openingFor(peer, null)).toEqual({ kind: 'unread', firstUnreadId: 'b', count: 2 });
  });

  it('opens at the newest where the transport keeps no read state (a group)', () => {
    expect(openingFor([theirs('a', 1), theirs('b', 2)], null)).toEqual({ kind: 'latest' });
  });

  it('opens at the newest when there is nothing', () => {
    expect(openingFor([], null)).toEqual({ kind: 'latest' });
  });
});

describe('moving the mark', () => {
  it('takes the first mark there is', () => {
    expect(advancedMark(null, mark('a', 1))).toEqual(mark('a', 1));
  });

  it('moves forward only', () => {
    expect(advancedMark(mark('b', 2), mark('c', 3))).toEqual(mark('c', 3));
    expect(advancedMark(mark('b', 2), mark('a', 1))).toBeNull();
    expect(advancedMark(mark('b', 2), mark('b', 2))).toBeNull();
  });
});

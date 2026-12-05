/**
 * A chat's recent list: what was opened last is first, and what the transcript names but was
 * never opened follows, newest message first. One entry per document or file.
 */
import { describe, expect, it } from 'vitest';
import { noteOpened, recentItems, RECENT_LIMIT, type OpenedRecord, type RecentItem } from '../recent-items';

const doc = (id: string, title: string, openedAt: number): OpenedRecord => ({ kind: 'document', id, title, openedAt });

describe('recentItems', () => {
  it('puts the document opened last first', () => {
    const items: readonly RecentItem[] = recentItems([doc('a', 'Alpha', 100), doc('b', 'Beta', 300), doc('c', 'Gamma', 200)], []);
    expect(items.map((i) => i.id)).toEqual(['b', 'c', 'a']);
  });

  it('lists documents the transcript names but nobody opened after the opened ones, newest first', () => {
    const items: readonly RecentItem[] = recentItems([doc('a', 'Alpha', 100)], [
      { kind: 'document', id: 'old', title: 'Old', namedAt: 10 },
      { kind: 'document', id: 'new', title: 'New', namedAt: 50 },
      { kind: 'document', id: 'a', title: 'Alpha (as sent)', namedAt: 5 },
    ]);
    expect(items.map((i) => [i.id, i.openedAt])).toEqual([['a', 100], ['new', null], ['old', null]]);
    expect(items[0]?.title).toBe('Alpha');
  });

  it('keeps a file and a document with the same id apart', () => {
    const items: readonly RecentItem[] = recentItems([doc('x', 'Doc', 1), { kind: 'file', id: 'x', title: 'x.pdf', openedAt: 2 }], []);
    expect(items.map((i) => `${i.kind}:${i.id}`)).toEqual(['file:x', 'document:x']);
  });
});

describe('noteOpened', () => {
  it('moves a reopened document to the front with its new time and title', () => {
    const next: readonly OpenedRecord[] = noteOpened([doc('a', 'Alpha', 100), doc('b', 'Beta', 200)], { kind: 'document', id: 'a', title: 'Alpha renamed' }, 300);
    expect(next).toEqual([doc('a', 'Alpha renamed', 300), doc('b', 'Beta', 200)]);
  });

  it('keeps the title it knew when the opener has none', () => {
    const next: readonly OpenedRecord[] = noteOpened([doc('a', 'Alpha', 100)], { kind: 'document', id: 'a', title: null }, 300);
    expect(next[0]?.title).toBe('Alpha');
  });

  it('forgets the least recently opened past the limit', () => {
    const many: OpenedRecord[] = Array.from({ length: RECENT_LIMIT }, (_, i) => doc(`d${i}`, `D${i}`, i));
    const next: readonly OpenedRecord[] = noteOpened(many, { kind: 'file', id: 'f', title: 'f.txt' }, 10_000);
    expect(next).toHaveLength(RECENT_LIMIT);
    expect(next[0]?.id).toBe('f');
    expect(next.some((r) => r.id === 'd0')).toBe(false);
  });

  it('records nothing for an untitled first open: there is no name to list it under', () => {
    expect(noteOpened([], { kind: 'file', id: 'f', title: null }, 1)).toEqual([]);
  });
});

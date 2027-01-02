/** The bounds the page holds an app's conversation to: one over any of them is refused whole. */
import { describe, expect, it } from 'vitest';
import { CONVERSATION_MAX_ENTRIES, CONVERSATION_MAX_LINE_CHARS, CONVERSATION_MAX_ROWS, CONVERSATION_MAX_TEXT_CHARS } from '../../sdk/generated/AbiConstants';
import { faceFits, rowsAfter } from '../conversation-rules';
import { card, party, row, said, view } from './conversation-fixtures';

type KeptLines = ReturnType<typeof rowsAfter>;

const rows = (n: number, from: number = 0): ReturnType<typeof row>[] => Array.from({ length: n }, (_, i: number) => row({ id: `r${from + i}`, at_ms: BigInt(from + i) }));

describe('a face', () => {
  it('is refused with a line too long, or too many of anything (control: each at its bound is shown)', () => {
    const long: string = 'x'.repeat(CONVERSATION_MAX_LINE_CHARS);
    expect(faceFits({ view: view({ audience: long }) })).toBe(true);
    expect(faceFits({ view: view({ audience: `${long}x` }) })).toBe(false);
    expect(faceFits({ view: view({ notice: said(long, 1n), empty: said(long) }) })).toBe(true);
    for (const over of [{ notice: said(`${long}x`) }, { empty: said(`${long}x`) }, { parties: [party({ state: said(`${long}x`) })] }, { asides: [{ heading: 'Work', empty: '', items: [{ title: 'dgx', lines: [said(`${long}x`)] }] }] }]) {
      expect(faceFits({ view: view(over) })).toBe(false);
    }
    expect(faceFits({ view: view({ parties: Array.from({ length: CONVERSATION_MAX_ENTRIES + 1 }, (_, i: number) => party({ id: `p${i}` })) }) })).toBe(false);
    expect(faceFits({ card: card({ lines: Array.from({ length: CONVERSATION_MAX_ENTRIES + 1 }, () => 'a') }) })).toBe(false);
    expect(faceFits({ card: card({ copy: { label: 'Link', text: `${long}x` } }) })).toBe(true);
  });

  it('counts characters, not halves of a pair', () => {
    expect(faceFits({ card: card({ heading: '😀'.repeat(CONVERSATION_MAX_LINE_CHARS) }) })).toBe(true);
  });

  it('is refused when two parties share an id', () => {
    expect(faceFits({ view: view({ parties: [party({ id: 'a' }), party({ id: 'a' })] }) })).toBe(false);
  });
});

describe('rows', () => {
  it('are kept in time order, replaced by id, and removed', () => {
    const first: KeptLines = rowsAfter([], { put: [row({ id: 'b', at_ms: 2n }), row({ id: 'a', at_ms: 1n })], gone: [] });
    expect(first?.map((r) => r.id)).toEqual(['a', 'b']);
    const second: KeptLines = rowsAfter(first ?? [], { put: [row({ id: 'a', at_ms: 1n, text: 'changed' }), row({ id: 'c', at_ms: 0n })], gone: ['b'] });
    expect(second?.map((r) => [r.id, r.text])).toEqual([['c', 'hello'], ['a', 'changed']]);
    expect(second?.[1]).not.toBe(first?.[0]);
  });

  it('keeps the same row when nothing in the call names it, so only what changed is drawn again', () => {
    const before: NonNullable<KeptLines> = rowsAfter([], { put: rows(2), gone: [] }) ?? [];
    expect(rowsAfter(before, { put: [row({ id: 'z', at_ms: 9n })], gone: [] })?.[0]).toBe(before[0]);
  });

  it('are refused past the page’s total, a text too long, or too many in one call (control: a removal makes room)', () => {
    let kept: NonNullable<KeptLines> = [];
    for (let i: number = 0; i < CONVERSATION_MAX_ROWS; i += 100) kept = rowsAfter(kept, { put: rows(100, i), gone: [] }) ?? kept;
    expect(kept).toHaveLength(CONVERSATION_MAX_ROWS);
    expect(rowsAfter(kept, { put: rows(1, 9000), gone: [] })).toBeNull();
    expect(rowsAfter(kept, { put: rows(1, 9000), gone: ['r0'] })).toHaveLength(CONVERSATION_MAX_ROWS);
    expect(rowsAfter([], { put: rows(101), gone: [] })).toBeNull();
    expect(rowsAfter([], { put: [row({ text: 'x'.repeat(CONVERSATION_MAX_TEXT_CHARS + 1) })], gone: [] })).toBeNull();
  });
});

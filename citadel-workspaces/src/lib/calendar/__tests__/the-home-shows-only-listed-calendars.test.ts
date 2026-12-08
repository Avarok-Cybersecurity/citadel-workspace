/**
 * The Calendar's home keeps to the calendars it lists (listed-reads.ts): a calendar read in the
 * everything view and then no longer listed (an install changed meanwhile) is left out, and an
 * entry whose calendar is unknown is drawn in the context's colour with a warning instead of
 * failing the render -- which once took the whole workspace down.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { aggregate, type Aggregate, type SourceRead } from '../sources/aggregate';
import type { Tint } from '../sources/calendar-sources';
import { listedReads, tintOfEntry } from '../sources/listed-reads';
import type { SourceLoad } from '../sources/use-everything';
import { entryKey, type CalendarEntry } from '../store';
import { event } from './event-fixture';

const entry = (node: string, id: string): CalendarEntry => ({ key: entryKey('node', node, null, `cal/event/${id}`), source: 'node', event: event({ id, origin_node: node }) });
const TINTS: ReadonlyMap<string, Tint> = new Map<string, Tint>([['mine', 'violet'], ['page:here', 'sky'], ['page:eng', 'emerald']]);
const HERE: SourceRead[] = [{ sourceId: 'page:here', entries: [entry('here', 'a')] }];

afterEach(() => vi.restoreAllMocks());

describe('the calendars the home shows', () => {
  it('keeps a listed calendar\'s read; control: leaves out one no longer listed, and one still loading', () => {
    const loads: ReadonlyMap<string, SourceLoad> = new Map<string, SourceLoad>([
      ['page:eng', { kind: 'ready', entries: [entry('eng', 'b')] }],
      ['page:gone', { kind: 'ready', entries: [entry('gone', 'c')] }],
      ['page:later', { kind: 'loading' }],
    ]);
    expect(listedReads(HERE, loads, TINTS).map((r: SourceRead) => r.sourceId)).toEqual(['page:here', 'page:eng']);
  });

  it('colours every entry it shows by its calendar, with nothing to warn about', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation((): void => undefined);
    const reads: SourceRead[] = listedReads(HERE, new Map<string, SourceLoad>([['page:gone', { kind: 'ready', entries: [entry('gone', 'c')] }]]), TINTS);
    const shown: Aggregate = aggregate(reads, new Set(['page:here', 'page:gone']));
    expect([...shown.entries.keys()].map((k: string) => tintOfEntry(TINTS, shown.sourceOf, k, 'sky'))).toEqual(['sky']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('draws an entry of an unknown calendar in the context\'s colour and says which, rather than throwing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation((): void => undefined);
    const key: string = entry('gone', 'c').key;
    expect(tintOfEntry(TINTS, new Map([[key, 'page:gone']]), key, 'amber')).toBe('amber');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(key));
  });
});

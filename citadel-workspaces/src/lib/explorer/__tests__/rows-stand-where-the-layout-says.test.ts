/** Sorting, date headings, which lines are drawn, where keys lead and what a press selects. */
import { describe, expect, it } from 'vitest';
import { found, orderAfter, sorted, type ExplorerEntry } from '../entries';
import { changedAt, dateGroup, dateWords, underName } from '../entry-words';
import { indexAfter, layoutRows, scrollToShow, seenLines, type RowsLayout } from '../rows-layout';
import { NOTHING_SELECTED, selectAt, type Selecting } from '../selection';

const entry = (name: string, over: Partial<ExplorerEntry>): ExplorerEntry => ({ key: `/${name}`, name, icon: 'file', kind: 'File', at: 1, size: 1, note: null, node: null, leads: null, ...over });
const namesOf = (list: readonly ExplorerEntry[]): string => list.map((e: ExplorerEntry): string => e.name).join(' ');
const NOW: number = new Date(2026, 11, 30, 14, 0).getTime();
const at = (day: number, hour: number): number => new Date(2026, 11, day, hour, 37).getTime();

describe('sorting', () => {
  const list: ExplorerEntry[] = [entry('b10', { at: 3, size: 5, kind: 'PDF' }), entry('b9', { at: 1, size: 9, kind: 'Text' }), entry('dir', { icon: 'folder', at: 2, size: null, kind: 'Folder' }), entry('odd', { at: null, size: null })];
  it('puts folders first except by date, numbers in their own order, and the unknown last', () => {
    expect(namesOf(sorted(list, { by: 'name', down: false }))).toBe('dir b9 b10 odd');
    expect(namesOf(sorted(list, { by: 'date', down: true }))).toBe('b10 dir b9 odd');
    expect(namesOf(sorted(list, { by: 'date', down: false }))).toBe('b9 dir b10 odd');
    expect(namesOf(sorted(list, { by: 'size', down: true }))).toBe('dir b9 b10 odd');
    expect(namesOf(sorted(list, { by: 'kind', down: true }))).toBe('dir b9 b10 odd');
  });
  it('turns round on a second press of the same head', () => {
    expect(orderAfter({ by: 'name', down: false }, 'date')).toEqual({ by: 'date', down: true });
    expect(orderAfter({ by: 'date', down: true }, 'date')).toEqual({ by: 'date', down: false });
  });
  it('finds a name whatever its accents', () => { expect(namesOf(found([entry('Médical', {}), entry('x', {})], ' medi '))).toBe('Médical'); });
});

describe('dates', () => {
  it('are grouped by the calendar', () => {
    expect([at(30, 0), at(29, 23), at(28, 9), at(23, 9), at(22, 9), at(1, 9), 1, null].map((t: number | null): string => dateGroup(t, NOW)))
      .toEqual(['Today', 'Yesterday', 'Previous 7 days', 'Previous 7 days', 'Previous 30 days', 'Previous 30 days', 'Earlier', 'No date']);
  });
  it('are said in words', () => {
    const words: ReturnType<typeof dateWords> = dateWords('en-US');
    expect(changedAt(at(30, 13), NOW, words).replace(/\s/g, ' ')).toBe('Today at 1:37 PM');
    expect(changedAt(at(28, 21), NOW, words).replace(/\s/g, ' ')).toBe('Dec 28, 2026 at 9:37 PM');
    expect(changedAt(null, NOW, words)).toBe('--');
    expect(underName(entry('x', { at: null, size: null, kind: 'Office' }), NOW, words)).toBe('Office');
  });
});

describe('the layout', () => {
  const five: ExplorerEntry[] = ['a', 'b', 'c', 'd', 'e'].map((n: string, i: number): ExplorerEntry => entry(n, { kind: i < 3 ? 'one' : 'two' }));
  const headingOf = (e: ExplorerEntry): string => e.kind;
  const list: RowsLayout = layoutRows({ entries: five, headingOf, across: 1, lineHeight: 32, headingHeight: 40 });
  const grid: RowsLayout = layoutRows({ entries: five, headingOf, across: 2, lineHeight: 100, headingHeight: 40 });
  it('puts a heading over each group and never two groups on one line', () => {
    expect(list.height).toBe(5 * 32 + 80);
    expect(list.lines.map((l): string => l.heading ?? String(l.from))).toEqual(['one', '0', '1', '2', 'two', '3', '4']);
    expect(grid.lines.filter((l): boolean => l.heading === null).map((l): number[] => [l.from, l.to])).toEqual([[0, 2], [2, 3], [3, 5]]);
  });
  it('draws what can be seen and a little past it, however long the list', () => {
    const many: RowsLayout = layoutRows({ entries: Array.from({ length: 5000 }, (_: unknown, i: number): ExplorerEntry => entry(String(i), {})), headingOf: null, across: 1, lineHeight: 32, headingHeight: 40 });
    for (const scroll of [0, 777, 80_000, many.height - 480]) {
      const seen: { from: number; to: number } = seenLines(many, scroll, 480);
      expect(seen.to - seen.from).toBeLessThanOrEqual(48);
      expect(seen.from * 32).toBeLessThanOrEqual(scroll);
      expect(seen.to * 32).toBeGreaterThanOrEqual(scroll + 480);
    }
  });
  it('leads the keys through lines and columns', () => {
    expect(indexAfter(list, 2, 'ArrowDown', 3)).toBe(3);
    expect(indexAfter(list, -1, 'ArrowDown', 3)).toBe(0);
    expect(indexAfter(list, 4, 'ArrowDown', 3)).toBe(4);
    expect(indexAfter(grid, 1, 'ArrowDown', 3)).toBe(2);
    expect(indexAfter(grid, 2, 'ArrowDown', 3)).toBe(3);
    expect(indexAfter(list, 0, 'PageDown', 3)).toBe(3);
    expect(indexAfter(list, 0, 'x', 3)).toBeNull();
    // With no entry to start from, only a key that moves picks one.
    for (const key of ['Escape', 'b', 'F2', 'Delete']) expect(indexAfter(list, -1, key, 3)).toBeNull();
  });
  it('scrolls only as far as it must', () => {
    expect(scrollToShow(list, 4, 0, 100)).toBe(list.height - 100);
    expect(scrollToShow(list, 1, 0, 200)).toBe(0);
    expect(scrollToShow(list, 0, 90, 100)).toBe(0);
    // Above the view: its top edge is as far as it scrolls.
    const second: number | undefined = list.lines.find((l): boolean => l.from === 1 && l.to === 2)?.top;
    expect(second).toBeGreaterThan(0);
    expect(scrollToShow(list, 1, list.height - 40, 40)).toBe(second);
  });
});

describe('selecting', () => {
  const order: string[] = ['a', 'b', 'c', 'd'];
  const press = (now: Selecting, key: string, toggle: boolean, reach: boolean): Selecting => selectAt(now, key, { toggle, reach }, order);
  it('reaches from where it began, shrinks as well as grows, and toggles one', () => {
    const b: Selecting = press(NOTHING_SELECTED, 'b', false, false);
    const reached: Selecting = press(b, 'd', false, true);
    expect([...reached.selected]).toEqual(['b', 'c', 'd']);
    expect([...press(reached, 'a', false, true).selected]).toEqual(['a', 'b']);
    expect([...press(reached, 'c', true, false).selected]).toEqual(['b', 'd']);
    expect([...press(reached, 'a', false, false).selected]).toEqual(['a']);
  });
});

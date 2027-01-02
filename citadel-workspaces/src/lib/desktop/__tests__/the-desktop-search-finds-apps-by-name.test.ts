/** The desktop's search: what a person typed, against the names of what can be opened here. */
import { describe, expect, it } from 'vitest';
import { foundByName, MAX_FOUND } from '../app-search';

const ALL: { name: string }[] = ['Files', 'Calendar', 'Kanban', 'Incident board', 'Whiteboard', 'synchronized.work'].map((name: string): { name: string } => ({ name }));
const found = (typed: string): string[] => foundByName(ALL, typed).map((e: { name: string }): string => e.name);

describe('the desktop search', () => {
  it('finds by the start of a name first, then by any part of it, whatever the case', () => {
    expect(found('KA')).toEqual(['Kanban']);
    expect(found('board')).toEqual(['Incident board', 'Whiteboard']);
    expect(found('i')).toEqual(['Incident board', 'Files', 'Whiteboard', 'synchronized.work']);
  });
  it('finds nothing for nothing typed, and nothing for a name nobody has', () => {
    expect(found('')).toEqual([]);
    expect(found('   ')).toEqual([]);
    expect(found('zebra')).toEqual([]);
  });
  it('offers a handful at most', () => {
    const many: { name: string }[] = Array.from({ length: 40 }, (_: unknown, i: number): { name: string } => ({ name: `App ${i}` }));
    expect(foundByName(many, 'app')).toHaveLength(MAX_FOUND);
  });
});

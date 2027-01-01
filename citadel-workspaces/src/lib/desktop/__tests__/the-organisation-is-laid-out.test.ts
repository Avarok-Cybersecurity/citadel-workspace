import type { Area } from '../window-types';
/** The organisation's graph: nothing lies on anything else, however large it is, and a card covers no name while there is room. */
import { describe, expect, it } from 'vitest';
import type { MapNode } from '../desk-map';
import { boundsOf, FINGER, firstOpen, layOut, orgTree, rootOf, type OrgBox, type OrgLayout, type OrgTree } from '../org-layout';
import { cardAt, firstView, onScreen, placeAt, wholeView, zoomed, type OrgView } from '../org-view';
import type { Rect } from '../window-types';

function company(tops: number, rooms: number, deep: number): (id: string) => MapNode | null {
  const nodes: Map<string, MapNode> = new Map();
  const add = (id: string, parent: string | null, children: string[]): void => { nodes.set(id, { id, name: id, kind: 'Room', parent, children }); };
  const ids = (n: number, of: string): string[] => Array.from({ length: n }, (_: unknown, i: number): string => `${of}.${i}`);
  add('w', null, ids(tops, 'w'));
  ids(tops, 'w').forEach((t: string): void => { add(t, 'w', ids(rooms, t)); ids(rooms, t).forEach((r: string): void => { add(r, t, ids(deep, r)); ids(deep, r).forEach((d: string): void => add(d, r, [])); }); });
  return (id: string): MapNode | null => nodes.get(id) ?? null;
}
const everything = (tree: OrgTree): ReadonlySet<string> => new Set(tree.keys());
const overlaps = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
function rooms(layout: OrgLayout): { of: string; r: Rect }[] { return [...layout.boxes.values()].flatMap((b: OrgBox) => [{ of: `${b.id} disc`, r: b.disc }, { of: `${b.id} name`, r: b.name }, ...(b.fold === null ? [] : [{ of: `${b.id} fold`, r: b.fold }])]); }

describe('the organisation', () => {
  it.each([[3, 3, 2, false], [10, 5, 5, false], [10, 5, 5, true]])('gives every circle, name and fold a room of its own (%i x %i x %i, phone %s)', (a: number, b: number, c: number, phone: boolean) => {
    const tree: OrgTree = orgTree('w', company(a, b, c));
    const all: { of: string; r: Rect }[] = rooms(layOut(tree, everything(tree), phone));
    all.forEach((x, i) => all.slice(i + 1).forEach((y) => { if (overlaps(x.r, y.r)) throw new Error(`${x.of} lies on ${y.of}`); }));
    all.filter((x) => x.of.endsWith('fold')).forEach((x) => expect(Math.min(x.r.w, x.r.h)).toBeGreaterThanOrEqual(FINGER));
  });

  it('opens a small one whole, and a large one to its second level with the way to where the person is', () => {
    const small: OrgTree = orgTree('w', company(3, 2, 1));
    expect(layOut(small, firstOpen(small, 'w'), false).boxes.size).toBe(small.size);
    const large: OrgTree = orgTree('w', company(10, 5, 5));
    expect(large.size).toBe(311);
    expect(large.get('w.1')?.inside).toBe(30);
    expect(layOut(large, firstOpen(large, 'w'), false).boxes.size).toBe(11);
    expect(layOut(large, firstOpen(large, 'w.3.1.2'), false).boxes.has('w.3.1.2')).toBe(true);
  });

  it('starts at the top of what the page has, and leaves out what it has no place for', () => {
    const node: (id: string) => MapNode | null = company(2, 1, 1);
    expect(rootOf('w.1.0.0', node)).toBe('w');
    const partial = (id: string): MapNode | null => (id === 'w.1' ? null : node(id));
    expect([...orgTree('w', partial).keys()]).toEqual(['w', 'w.0', 'w.0.0', 'w.0.0.0']);
    expect(orgTree('w', partial).get('w')?.children).toEqual(['w.0']);
  });

  it('zooms about the pointer, within its bounds, and finds the place under it', () => {
    const tree: OrgTree = orgTree('w', company(3, 2, 1));
    const layout: OrgLayout = layOut(tree, everything(tree), false);
    const area: Area = { w: 1280, h: 700 };
    const view: OrgView = firstView(layout, 'w', area, false);
    const at: Rect = onScreen((layout.boxes.get('w.1') as OrgBox).disc, view);
    const [x, y]: number[] = [at.x + at.w / 2, at.y + at.h / 2];
    expect(placeAt(layout, zoomed(view, 1.7, x, y), x, y)).toBe('w.1');
    expect(zoomed(view, 100, 0, 0).k).toBe(2);
    expect(zoomed(view, 0.001, 0, 0).k).toBe(0.2);
  });

  it('puts the card of every place where it covers no other place\'s name', () => {
    const tree: OrgTree = orgTree('w', company(3, 2, 1));
    const layout: OrgLayout = layOut(tree, everything(tree), false);
    const area: Area = { w: 1280, h: 740 };
    const view: OrgView = wholeView(layout, area);
    [...layout.boxes.keys()].forEach((id: string): void => {
      const spot: { x: number; y: number } = cardAt(layout, view, id, { w: 304, h: 300 }, area);
      [...layout.boxes.values()].forEach((b: OrgBox): void => { if (b.id !== id && overlaps({ ...spot, w: 304, h: 300 }, onScreen(boundsOf(b), view))) throw new Error(`the card of ${id} lies on ${b.id}`); });
    });
  });
});

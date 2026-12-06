/**
 * The scroll anchor's choice and the anchor reports' coalescing, over stand-in ports: the
 * worker's hit test and peer view are I/O, and what is under test here is only which anchor is
 * followed (a line pushed across a page break is not) and that a burst of reports collapses to
 * the latest. The real ports are exercised end to end by a-peers-edits-never-move-my-view.test.tsx.
 */
import { describe, expect, it } from 'vitest';
import { ScrollAnchor, type AnchorPorts } from '../scroll-anchor';
import { coalesced } from '../coalesced';
import type { AnchorMove, EditorPosition, PageRect } from '../controller';

const at = (n: number): EditorPosition => new Uint8Array([n, 0]) as EditorPosition;
const rect = (page: number, y: number): PageRect => ({ page, rect: { x: 0, y, width: 0, height: 100 } });

/** Each position's rect before and after the update, by its first byte. */
function ports(before: readonly PageRect[], after: readonly PageRect[]): { ports: AnchorPorts; applied: () => void } {
  let done: boolean = false;
  return {
    ports: {
      hitTest: async (_page: number, _x: number, y: number): Promise<EditorPosition> => at(y),
      rectOf: async (p: EditorPosition): Promise<PageRect | null> => (done ? after : before)[p[0]] ?? null,
    },
    applied: (): void => { done = true; },
  };
}

describe('the scroll anchor', () => {
  it('follows the first anchor that stayed on its page', async () => {
    const { ports: p, applied } = ports([rect(2, 9000), rect(3, 2000)], [rect(3, 1000), rect(3, 2300)]);
    const anchor: ScrollAnchor = new ScrollAnchor(p);
    await anchor.at([{ page: 2, x: 0, y: 0 }, { page: 3, x: 0, y: 1 }]);
    const { anchor: move } = await anchor.around(async () => applied());
    expect(move).toEqual({ before: rect(3, 2000), after: rect(3, 2300) });
  });

  it('reports nothing before the view names an anchor', async () => {
    const { ports: p, applied } = ports([], []);
    const result: { readonly value: number; readonly anchor: AnchorMove | null } = await new ScrollAnchor(p).around(async () => { applied(); return 7; });
    expect(result).toEqual({ value: 7, anchor: null });
  });
});

describe('coalesced reports', () => {
  it('run one at a time, a burst collapsing to its latest', async () => {
    const ran: number[] = [];
    let release: () => void = (): void => undefined;
    const report: (n: number) => void = coalesced(async (n: number): Promise<void> => {
      ran.push(n);
      await new Promise<void>((resolve) => { release = resolve; });
    }, (error: unknown): never => { throw error; });
    for (const n of [1, 2, 3, 4]) report(n);
    expect(ran).toEqual([1]);
    release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ran).toEqual([1, 4]);
  });
});

/**
 * Moving between node pages: into a child enters from the right, back to an
 * ancestor from the left, and a sibling or another branch cross-fades, because
 * it is neither deeper nor shallower. Lite fades only; off is still.
 */
import { describe, it, expect } from 'vitest';
import type { DomainNode } from '@/components/layout/sidebar/tree-node-types';
import { pageDirection } from '@/lib/page-direction';
import { entranceKeyframes, ENTRANCE_SHIFT_PX } from '@/hooks/use-page-entrance';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';

function node(id: string, parent: string | null): DomainNode {
  return { id, parent_id: parent } as DomainNode;
}

// office A holds rooms a1 and a2; a1 holds a document a1x. Office B holds b1.
const NODES: Record<string, DomainNode> = Object.fromEntries(
  [node('A', null), node('a1', 'A'), node('a2', 'A'), node('a1x', 'a1'), node('B', null), node('b1', 'B')].map((n: DomainNode): [string, DomainNode] => [n.id, n]),
);

describe('pageDirection', () => {
  it('is down into a child, and into any deeper descendant', () => {
    expect(pageDirection(NODES, 'A', 'a1')).toBe('down');
    expect(pageDirection(NODES, 'A', 'a1x')).toBe('down');
  });

  it('is up to a parent, and to any ancestor', () => {
    expect(pageDirection(NODES, 'a1', 'A')).toBe('up');
    expect(pageDirection(NODES, 'a1x', 'A')).toBe('up');
  });

  it('treats the workspace root as above every space, though no space names it as a parent', () => {
    expect(pageDirection(NODES, WORKSPACE_ROOT_ID, 'B')).toBe('down');
    expect(pageDirection(NODES, 'b1', WORKSPACE_ROOT_ID)).toBe('up');
  });

  it('is across between siblings and between branches', () => {
    expect(pageDirection(NODES, 'a1', 'a2')).toBe('across');
    expect(pageDirection(NODES, 'a1x', 'b1')).toBe('across');
    expect(pageDirection(NODES, 'A', 'B')).toBe('across');
  });

  it('is none with no page before, or the same page', () => {
    expect(pageDirection(NODES, null, 'A')).toBe('none');
    expect(pageDirection(NODES, 'A', 'A')).toBe('none');
  });
});

describe('entranceKeyframes', () => {
  it('slides in from the right going down, from the left going up, fading in either way', () => {
    expect(entranceKeyframes('down', 'full')?.[0]).toEqual({ opacity: 0, transform: `translateX(${ENTRANCE_SHIFT_PX}px)` });
    expect(entranceKeyframes('up', 'full')?.[0]).toEqual({ opacity: 0, transform: `translateX(-${ENTRANCE_SHIFT_PX}px)` });
  });

  it('cross-fades across, with nothing transformed', () => {
    expect(entranceKeyframes('across', 'full')).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  });

  it('only fades under Lite, and does nothing when motion is off or nothing moved', () => {
    expect(entranceKeyframes('down', 'lite')).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(entranceKeyframes('down', 'off')).toBeNull();
    expect(entranceKeyframes('none', 'full')).toBeNull();
  });
});

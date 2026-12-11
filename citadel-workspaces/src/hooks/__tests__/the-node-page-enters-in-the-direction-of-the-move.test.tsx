/**
 * The node page plays its entrance on the page's own element when the node
 * changes: from the right going down, from the left going up, nothing on the
 * first page, under motion off, or on a desktop.
 *
 * jsdom has no Web Animations API, so the element's `animate` is a recorder:
 * the one stand-in here, for a browser surface jsdom lacks. Real engines are
 * where the motion itself is seen.
 */
import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { RefObject } from 'react';
import type { DomainNode } from '@/components/layout/sidebar/tree-node-types';
import type { MotionTier } from '@/lib/motion-tier';
import { usePageEntrance } from '@/hooks/use-page-entrance';

const NODES: Record<string, DomainNode> = {
  A: { id: 'A', parent_id: null } as DomainNode,
  a1: { id: 'a1', parent_id: 'A' } as DomainNode,
};

interface Props { id: string | null; tier: MotionTier; enabled: boolean }

interface Rig { played: Keyframe[][]; go: (p: Props) => void }

function setup(first: Props): Rig {
  const played: Keyframe[][] = [];
  const el: HTMLDivElement = document.createElement('div');
  el.animate = ((frames: Keyframe[]): Animation => { played.push(frames); return { cancel: (): void => {} } as Animation; }) as HTMLElement['animate'];
  const ref: RefObject<HTMLDivElement> = { current: el };
  const { rerender } = renderHook((p: Props): void => usePageEntrance(ref, p.id, NODES, p.tier, p.enabled), { initialProps: first });
  return { played, go: (p: Props): void => rerender(p) };
}

describe('usePageEntrance', () => {
  it('slides in from the right into a child and from the left back to its parent', () => {
    const { played, go } = setup({ id: 'A', tier: 'full', enabled: true });
    expect(played).toEqual([]);
    go({ id: 'a1', tier: 'full', enabled: true });
    go({ id: 'A', tier: 'full', enabled: true });
    expect(played.map((f: Keyframe[]): unknown => f[0]?.transform)).toEqual(['translateX(32px)', 'translateX(-32px)']);
  });

  it('is still with motion off, and on a desktop', () => {
    const off: Rig = setup({ id: 'A', tier: 'off', enabled: true });
    off.go({ id: 'a1', tier: 'off', enabled: true });
    expect(off.played).toEqual([]);
    const desktop: Rig = setup({ id: 'A', tier: 'full', enabled: false });
    desktop.go({ id: 'a1', tier: 'full', enabled: false });
    expect(desktop.played).toEqual([]);
  });
});

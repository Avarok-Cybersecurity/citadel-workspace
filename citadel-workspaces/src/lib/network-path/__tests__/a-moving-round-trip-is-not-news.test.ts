import { describe, expect, it } from 'vitest';
import { graphNews, toGraph } from '../graph';
import { DOWN, sampleLinks, sampleTopology, W, type Link } from '@/test/network-topology-sample';
import type { TopologyGraph } from '../model';

const graphOf = (seq: bigint, links: Link[]): TopologyGraph => toGraph(sampleTopology(seq, 10, links));

describe('graphNews', () => {
  it('is the same for two snapshots whose only difference is the figures the agent measured', () => {
    const moved: Link[] = sampleLinks().map((l: Link): Link => (l[2].rtt_ms == null ? l : [l[0], l[1], W(l[2].rtt_ms + 7, 9, 1.5, 1000, l[2].cost.class), l[3]]));
    expect(graphNews(graphOf(2n, moved))).toBe(graphNews(graphOf(1n, sampleLinks())));
  });

  it('changes when a link fails', () => {
    const failed: Link[] = sampleLinks().map((l: Link): Link => (l[0] === 'me' && l[1] === 'sam' ? [l[0], l[1], DOWN, { ...l[3], state: 'failed' }] : l));
    expect(graphNews(graphOf(2n, failed))).not.toBe(graphNews(graphOf(1n, sampleLinks())));
  });

  it('changes when what uses a link changes', () => {
    const moved: Link[] = sampleLinks().map((l: Link): Link => (l[0] === 'me' && l[1] === 'sam' ? [l[0], l[1], l[2], { ...l[3], in_use_by: ['p2p_control'] }] : l));
    expect(graphNews(graphOf(2n, moved))).not.toBe(graphNews(graphOf(1n, sampleLinks())));
  });
});

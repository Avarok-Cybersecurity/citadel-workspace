/** "Links in use" counts what is drawn: two edges between the same two cards lie on one line. */
import { describe, expect, it } from 'vitest';
import { sampleTopology } from '@/test/network-topology-sample';
import { linksInUse } from '../connections';
import { toGraph } from '../graph';
import type { GraphEdge, TopologyGraph } from '../model';

const graph: TopologyGraph = toGraph(sampleTopology(1n, 1_000));

describe('links in use', () => {
  it('counts a second way between the same cards, whichever way it points, as the line already there', () => {
    const before: ReturnType<typeof linksInUse> = linksInUse(graph);
    const idle: GraphEdge = [...graph.edges.values()].find((e: GraphEdge): boolean => e.inUseBy.length === 0) as GraphEdge;
    const busy: GraphEdge = { ...idle, id: 'second', source: idle.target, target: idle.source, state: 'active', inUseBy: ['c2s'] };
    const after: ReturnType<typeof linksInUse> = linksInUse({ ...graph, edges: new Map([...graph.edges, [busy.id, busy]]) });
    expect(after).toEqual({ total: before.total, inUse: before.inUse + 1 });
  });
});

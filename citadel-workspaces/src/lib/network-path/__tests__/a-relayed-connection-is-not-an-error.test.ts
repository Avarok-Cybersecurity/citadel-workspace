/**
 * Behind a carrier's shared address (mobile networks, many offices) no direct path opens and
 * everything goes over a relay. That works, so nothing about it is drawn or worded as a failure;
 * a link that nothing stands in for still is. And no address is ever given for a device: the one a
 * carrier shares between customers is not this device's.
 */
import { describe, expect, it } from 'vitest';
import { flowElements } from '@/components/network-path/graph/flow-elements';
import type { TopologyFlowEdge } from '@/components/network-path/graph/TopologyEdgeLine';
import { DOWN, sampleLinks, SAMPLE_CIDS, sampleTopology, type Link } from '@/test/network-topology-sample';
import { sampleTopologyWithWebTransport } from '@/test/network-topology-sample-wt';
import { NAT_COPY } from '../copy';
import { carriedAnotherWay } from '../detour';
import { toGraph } from '../graph';
import type { GraphEdge, PathChoice, PathChoices, TopologyGraph } from '../model';
import { panelView, peerNodeId, type PathRowView } from '../selection';
import type { WireTopology } from '../wire';

const fail = (l: Link): Link => [l[0], l[1], DOWN, { ...l[3], state: 'failed', in_use_by: [] }];
const relayedOnly = (): Link[] => sampleLinks().map((l: Link): Link => (l[3].path_kind === 'direct' ? fail(l) : l));
const graphOf = (links: Link[]): TopologyGraph => toGraph(sampleTopology(1n, 0, links));
const failedEdges = (g: TopologyGraph): GraphEdge[] => [...g.edges.values()].filter((e: GraphEdge): boolean => e.state === 'failed');
const none: ReadonlySet<string> = new Set<string>();

const drawn = (graph: TopologyGraph, pathEdges: ReadonlySet<string> = none): TopologyFlowEdge[] => flowElements({
  graph, cls: 'messaging', chosenId: null, pathNodes: none, pathEdges, draining: none, frame: 'page', moving: false, captions: new Map(),
  acts: { enterTo: 'open', of: (): null => null },
}).edges.filter((e: TopologyFlowEdge): boolean => e.data?.edge.state === 'failed');

const directRow = (graph: TopologyGraph, choices: PathChoices = new Map()): PathRowView | undefined =>
  panelView(graph, choices, peerNodeId(graph, SAMPLE_CIDS.sam) as string, 'messaging').rows.find((r: PathRowView): boolean => r.category === 'direct');

describe('a connection that goes over a relay', () => {
  it('draws no cross on the direct links that did not open', () => {
    const edges: TopologyFlowEdge[] = drawn(graphOf(relayedOnly()));
    expect(edges).toHaveLength(3);
    expect(edges.map((e) => [e.data?.detoured, e.data?.mark])).toEqual(edges.map(() => [true, null]));
  });

  it('says the direct path is not available here, not that it failed', () => {
    expect(directRow(graphOf(relayedOnly()))?.status).toBe('detour');
  });

  it('is not alarmed by a WebTransport spare the network blocks, while the workspace is connected', () => {
    const g: TopologyGraph = toGraph(sampleTopologyWithWebTransport(1n, 0, 'unreachable'));
    const spare: GraphEdge[] = failedEdges(g).filter((e: GraphEdge): boolean => e.transport === 'web_transport');
    expect(spare).toHaveLength(1);
    expect(carriedAnotherWay(g, spare[0])).toBe(true);
  });

  it('gives a symmetric NAT no warning', () => {
    expect(NAT_COPY.symmetric).toMatchObject({ tone: 'plain', detail: expect.stringContaining('mobile networks') });
  });
});

describe('a link nothing stands in for', () => {
  const alone: Link[] = sampleLinks().filter((l: Link): boolean => l[1] === 'sam' && l[0] === 'me').map(fail);

  it('is marked failed when no other path to that peer works', () => {
    const g: TopologyGraph = graphOf(alone);
    const [edge]: TopologyFlowEdge[] = drawn(g);
    expect(edge.data?.detoured).toBe(false);
    expect(edge.data?.mark).not.toBeNull();
    expect(directRow(g)?.status).toBe('failed');
  });

  it('is marked failed while traffic is pinned to it', () => {
    const g: TopologyGraph = graphOf(relayedOnly());
    const sam: string = peerNodeId(g, SAMPLE_CIDS.sam) as string;
    const direct: GraphEdge = failedEdges(g).find((e: GraphEdge): boolean => e.target === sam) as GraphEdge;
    const marks: (boolean | undefined)[] = drawn(g, new Set([direct.id])).filter((e) => e.id === direct.id).map((e) => e.data?.detoured);
    expect(marks).toEqual([false]);
    const pin: PathChoice = { category: 'direct', pinned: true, reason: 'pinned', nodeIds: [g.meId, sam], warning: null, pinnedPath: 'direct', overridden: false };
    expect(directRow(g, new Map([[sam, new Map([['messaging', pin]])]]))?.status).toBe('failed');
  });

  it('is marked failed when the workspace itself is unreachable', () => {
    const g: TopologyGraph = graphOf(sampleLinks().map((l: Link): Link => (l[0] === 'me' && l[1] === 'srv' ? fail(l) : l)));
    const server: GraphEdge = failedEdges(g).find((e: GraphEdge): boolean => e.pathKind === 'c2s') as GraphEdge;
    expect(carriedAnotherWay(g, server)).toBe(false);
  });
});

describe('an address on the map', () => {
  it('is a relay\'s only: one on this device or a peer is not taken over', () => {
    const wire: WireTopology = sampleTopology(1n, 0, sampleLinks(), { relays: { txe: { address: 'turn1.example.net', ips: ['203.0.113.7'] } } });
    for (const n of [wire.my_node, ...wire.nodes]) {
      if (n.kind === 'me' || n.kind === 'peer' || n.kind === 'volunteer') { n.relay_address = '203.0.113.200'; n.relay_ips = ['203.0.113.200']; }
    }
    const shown: string[] = [...toGraph(wire).nodes.values()].filter((n) => n.address !== null || n.ips !== null).map((n) => n.label);
    expect(shown).toEqual(['Avarok relay 1']);
  });
});

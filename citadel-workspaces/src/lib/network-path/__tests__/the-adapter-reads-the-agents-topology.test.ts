import { describe, expect, it } from 'vitest';
import { toChoice, toGraph } from '../graph';
import { sampleSelection, sampleTopology, SAMPLE_CIDS, SPEC } from '@/test/network-topology-sample';
import type { WireTopology } from '../wire';
import { coordinateKey } from '../model';
import type { GraphEdge, TopologyGraph } from '../model';
import type { WireEdge, WireNode, WireSelection } from '../wire';

describe('toGraph', () => {
  it('keys every node by coordinate and keeps me apart', () => {
    const g: TopologyGraph = toGraph(sampleTopology(1n, 1_000));
    expect(g.nodes.size).toBe(9);
    expect(g.meId).toBe(coordinateKey(SPEC.me.p));
    expect(g.nodes.get(g.meId)?.kind).toBe('me');
    expect(g.nodes.get(coordinateKey(SPEC.sam.p))?.cid).toBe(SAMPLE_CIDS.sam);
    expect(g.timestamp).toBe(1_000);
    expect(g.seq).toBe(1n);
  });

  it('keeps an edge listed both outbound and inbound once', () => {
    const t: WireTopology = sampleTopology(1n, 1_000);
    const sam: WireNode | undefined = t.nodes.find((n) => n.label === 'Sam');
    const toSam: WireEdge | undefined = t.my_node.outbound_edges.find((e) => coordinateKey(e.to_point) === coordinateKey(SPEC.sam.p));
    if (!sam || !toSam) throw new Error('sample changed');
    sam.inbound_edges.push(toSam);
    expect(toGraph(t).edges.size).toBe(15);
  });

  it('keeps two transports between the same pair as two edges', () => {
    const t: WireTopology = sampleTopology(1n, 1_000);
    const e: WireEdge = t.my_node.outbound_edges[1];
    t.my_node.outbound_edges.push({ ...e, edge_attributes: { ...e.edge_attributes, transport: 'turn_tcp' } });
    expect(toGraph(t).edges.size).toBe(16);
  });

  it('refuses an edge that ends outside the snapshot', () => {
    const t: WireTopology = sampleTopology(1n, 1_000);
    t.my_node.outbound_edges.push({ ...t.my_node.outbound_edges[0], to_point: { x: 1, y: 2, z: 3 } });
    expect(() => toGraph(t)).toThrow(/ends outside the snapshot/);
  });

  it('refuses a kind this version cannot show', () => {
    const t: { nodes: { kind: string }[] } = sampleTopology(1n, 1_000) as unknown as { nodes: { kind: string }[] };
    t.nodes[0].kind = 'satellite';
    expect(() => toGraph(t as unknown as WireTopology)).toThrow(/cannot show: satellite/);
  });

  it('reads an absent optional as null, whether it came as undefined (WASM) or null (JSON)', () => {
    const t: WireTopology = sampleTopology(1n, 1_000);
    t.nodes[0].region = undefined;
    t.nodes[1].region = null;
    t.my_node.outbound_edges[0].weight.rtt_ms = undefined;
    t.my_node.outbound_edges[1].weight.rtt_ms = null;
    const g: TopologyGraph = toGraph(t);
    expect(g.nodes.get(coordinateKey(t.nodes[0]))?.region).toBeNull();
    expect(g.nodes.get(coordinateKey(t.nodes[1]))?.region).toBeNull();
    const [a, b] = [...g.edges.values()];
    expect([a.metrics.rttMs, b.metrics.rttMs]).toEqual([null, null]);
  });

  it('carries a relay\'s country, address and resolved IPs, and reads a node without them (an older agent) as none', () => {
    const t: WireTopology = sampleTopology(1n, 1_000);
    const listed: WireNode = t.nodes.find((n) => n.kind === 'transformer') as WireNode;
    listed.country = 'US';
    listed.relay_address = 'turn1.example.net';
    listed.relay_ips = ['203.0.113.7', '2001:db8::7'];
    const older: WireNode = t.nodes.find((n) => n.kind === 'turn_relay') as WireNode;
    older.country = undefined;
    const g: TopologyGraph = toGraph(t);
    const [relay, other] = [listed, older].map((n) => g.nodes.get(coordinateKey(n)));
    expect([relay?.country, relay?.address, relay?.ips]).toEqual(['US', 'turn1.example.net', ['203.0.113.7', '2001:db8::7']]);
    expect([other?.country, other?.address, other?.ips]).toEqual([null, null, null]);
  });

  it('carries the agent\'s routes, cost class and usage onto each edge', () => {
    const g: TopologyGraph = toGraph(sampleTopology(1n, 1_000));
    const toRelay: GraphEdge | undefined = g.edges.get(`${coordinateKey(SPEC.me.p)}|${coordinateKey(SPEC.txe.p)}|turn_udp`);
    expect(toRelay?.routes.map((r) => [r.route_id, r.peer_cid])).toEqual([[2, SAMPLE_CIDS.sam], [6, SAMPLE_CIDS.alex]]);
    expect(toRelay?.cost).toBe('operated');
    expect(toRelay?.inUseBy).toEqual(['media']);
  });
});

describe('toChoice', () => {
  it('spells a selection as node ids from me to the peer, with the agent\'s kind, reason and warning', () => {
    const { peerId, cls, choice } = toChoice(sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], true, 'pinned_path_failing'));
    expect(cls).toBe('media');
    expect(peerId).toBe(coordinateKey(SPEC.sam.p));
    expect(choice).toEqual({
      nodeIds: [coordinateKey(SPEC.me.p), coordinateKey(SPEC.txe.p), peerId], category: 'owned_relay', pinned: true, reason: 'pinned', warning: 'pinned_path_failing', pinnedPath: null, overridden: null,
    });
  });

  it('reads an absent warning as none', () => {
    const s: WireSelection = sampleSelection('sam', 'reliable', 'direct', [], false);
    s.warning = undefined;
    expect(toChoice(s).choice.warning).toBeNull();
  });
});

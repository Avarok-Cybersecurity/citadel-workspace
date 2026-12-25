/**
 * This device's connection to the workspace: the transport it is on (WebSocket until the session
 * can move), and the WebTransport path measured through the relay the server chose, with that
 * path's round trip and loss. A relay's WT edge is read from its node; a peer never has one.
 */
import { describe, expect, it } from 'vitest';
import { toGraph } from '../graph';
import { coordinateKey, type GraphEdge, type GraphNode, type TopologyGraph } from '../model';
import { pathAlong, type PathOption } from '../paths';
import { serverConnection, type ServerConnectionView, type ServerPathView } from '../server-paths';
import type { WireTopology } from '../wire';
import { sampleTopology, SPEC } from '@/test/network-topology-sample';
import { sampleTopologyWithWebTransport, WT_RELAY_ADDRESS, WT_RELAY_LABEL } from '@/test/network-topology-sample-wt';

const graphIn = (state: 'standby' | 'probing' | 'unreachable' | 'active'): TopologyGraph => toGraph(sampleTopologyWithWebTransport(1n, 0, state));
const connection = (g: TopologyGraph): ServerConnectionView => {
  const v: ServerConnectionView | null = serverConnection(g, false);
  if (v === null) throw new Error('the sample has a workspace server');
  return v;
};
const wtPath = (v: ServerConnectionView): ServerPathView => {
  const p: ServerPathView | undefined = v.paths.find((x) => x.transport === 'web_transport');
  if (p === undefined) throw new Error('no WebTransport path');
  return p;
};

describe('the connection to the workspace server', () => {
  it('is on the WebSocket, with the measured WebTransport path through relay 1 as a standby', () => {
    const v: ServerConnectionView = connection(graphIn('standby'));
    expect(v.activeTransport).toBe('c2s_web_socket');
    expect(v.paths.map((p) => [p.transport, p.status])).toEqual([['c2s_web_socket', 'use'], ['web_transport', 'standby']]);
    const wt: ServerPathView = wtPath(v);
    expect(wt.via.map((n) => n.label)).toEqual([WT_RELAY_LABEL]);
    expect(wt.metrics.rttMs).toBe(33);
    expect(wt.metrics.lossPct).toBeCloseTo(0.4, 5);
  });

  it('names WebTransport as the transport in use once the session runs over it', () => {
    const v: ServerConnectionView = connection(graphIn('active'));
    expect(v.activeTransport).toBe('web_transport');
    expect(v.paths[0].transport).toBe('web_transport');
    expect(v.paths.find((p) => p.transport === 'c2s_web_socket')?.status).toBe('standby');
  });

  it('says an unreachable edge failed and a measuring one has no figures yet', () => {
    const down: ServerPathView = wtPath(connection(graphIn('unreachable')));
    expect(down.status).toBe('failed');
    const probing: ServerPathView = wtPath(connection(graphIn('probing')));
    expect(probing.status).toBe('probing');
    expect(probing.metrics.rttMs).toBeNull();
  });

  it('has no WebTransport path in a snapshot without one', () => {
    expect(connection(toGraph(sampleTopology(1n, 0))).paths.map((p) => p.transport)).toEqual(['c2s_web_socket']);
  });
});

describe("a relay's WebTransport edge", () => {
  it('is read from the relay, with its host, and only the relay', () => {
    const g: TopologyGraph = graphIn('standby');
    const withEdge: GraphNode[] = [...g.nodes.values()].filter((n) => n.webTransport !== null);
    expect(withEdge.map((n) => [n.label, n.webTransport, n.address])).toEqual([[WT_RELAY_LABEL, { state: 'standby' }, WT_RELAY_ADDRESS]]);
  });

  it('is never read from a peer, even one whose node carried the field', () => {
    const t: WireTopology = sampleTopologyWithWebTransport(1n, 0, 'standby');
    const nodes: WireTopology['nodes'] = t.nodes.map((n) => (n.label === 'Sam' ? { ...n, ...({ web_transport: { state: 'standby' } } as Record<string, unknown>) } : n));
    const sam: GraphNode | undefined = toGraph({ ...t, nodes }).nodes.get(coordinateKey(SPEC.sam.p));
    expect(sam?.webTransport).toBeNull();
    expect(sam?.address).toBeNull();
  });

  it('refuses a state this version does not know rather than guessing one', () => {
    const t: WireTopology = sampleTopologyWithWebTransport(1n, 0, 'standby');
    const nodes: WireTopology['nodes'] = t.nodes.map((n) => (n.label === WT_RELAY_LABEL ? { ...n, ...({ web_transport: { state: 'warming' } } as Record<string, unknown>) } : n));
    expect([...toGraph({ ...t, nodes }).nodes.values()].some((n) => n.webTransport !== null)).toBe(false);
  });
});

describe('two edges between you and the relay', () => {
  it('are both kept: the TURN edge and the WebTransport edge', () => {
    const g: TopologyGraph = graphIn('standby');
    const relayId: string = coordinateKey(SPEC.txe.p);
    const pair: GraphEdge[] = [...g.edges.values()].filter((e) => e.source === g.meId && e.target === relayId);
    expect(pair.map((e) => [e.transport, e.pathKind]).sort()).toEqual([['turn_udp', 'turn'], ['web_transport', 'c2s']]);
  });

  it('gives a path whose loss is not measured its round trip only', () => {
    const t: WireTopology = sampleTopologyWithWebTransport(1n, 0, 'standby');
    for (const e of t.my_node.outbound_edges) if (e.edge_attributes.transport === 'web_transport') e.weight.loss_pct = null;
    const wt: ServerPathView = wtPath(connection(toGraph(t)));
    expect([wt.metrics.rttMs, wt.metrics.lossPct]).toEqual([33, null]);
  });
});

describe("a peer's path over the relay", () => {
  it('takes the relay hop, never the standby WebTransport hop to the same relay', () => {
    const g: TopologyGraph = graphIn('standby');
    const media: PathOption | null = pathAlong(g, [g.meId, coordinateKey(SPEC.txe.p), coordinateKey(SPEC.sam.p)]);
    expect(media?.edges.map((e) => e.transport)).toEqual(['turn_udp', 'turn_udp']);
  });
});

/**
 * A relay running a WebTransport edge says so on its graph card (badge and state, named for a
 * screen reader) and in its tooltip; the panel says which transport this device's connection is on
 * and lists the measured WebTransport path with its round trip and loss; the legend explains it.
 * The production components, fed the graph the agent's snapshot becomes.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import { TopologyNodeCard, type TopologyFlowNode } from '../graph/TopologyNodeCard';
import { GraphTooltip } from '../graph/GraphTooltip';
import { ServerPathsSection } from '../panel/ServerPathsSection';
import { PathLegend } from '../panel/PathLegend';
import { toGraph } from '@/lib/network-path/graph';
import type { GraphNode, TopologyGraph, WebTransportState } from '@/lib/network-path/model';
import type { WireTopology } from '@/lib/network-path/wire';
import { SAMPLE_CIDS } from '@/test/network-topology-sample';
import { sampleTopologyWithWebTransport, WT_RELAY_ADDRESS, WT_RELAY_LABEL } from '@/test/network-topology-sample-wt';

afterEach(cleanup);

const graphIn = (state: WebTransportState): TopologyGraph => toGraph(sampleTopologyWithWebTransport(1n, 0, state));
const relayIn = (g: TopologyGraph): GraphNode => [...g.nodes.values()].find((n) => n.label === WT_RELAY_LABEL) as GraphNode;

function card(node: GraphNode, phone: boolean = false): HTMLElement {
  const props: NodeProps<TopologyFlowNode> = {
    id: node.id, type: 'topology', data: { node, onPath: false, dimmed: false, chosen: false, phone },
    selected: false, dragging: false, draggable: false, selectable: false, deletable: false, isConnectable: false,
    zIndex: 0, positionAbsoluteX: 0, positionAbsoluteY: 0,
  };
  return render(<ReactFlowProvider><TopologyNodeCard {...props} /></ReactFlowProvider>).container;
}

describe("a relay's card", () => {
  it.each([
    ['standby', 'WT · Standby', 'WebTransport: Standby'],
    ['probing', 'WT · Measuring', 'WebTransport: Measuring'],
    ['unreachable', 'WT · Unreachable', 'WebTransport: Unreachable'],
    ['active', 'WT · In use', 'WebTransport: In use'],
  ] as const)('shows its WebTransport edge %s', (state, text, name) => {
    const badge: HTMLElement = within(card(relayIn(graphIn(state)))).getByTestId('np-wt-badge');
    expect(badge.textContent).toBe(text);
    expect(badge.getAttribute('aria-label')).toBe(name);
    expect(badge.dataset.state).toBe(state);
  });

  it('keeps the badge on a phone card', () => {
    expect(within(card(relayIn(graphIn('standby')), true)).getByTestId('np-wt-badge').textContent).toBe('WT · Standby');
  });

  it('shows no badge on a relay, or a peer, without an edge', () => {
    const g: TopologyGraph = graphIn('standby');
    const others: GraphNode[] = [...g.nodes.values()].filter((n) => n.label !== WT_RELAY_LABEL);
    for (const n of others) {
      cleanup();
      expect(within(card(n)).queryByTestId('np-wt-badge')).toBeNull();
    }
  });

  it('names the edge and its state in the tooltip, and a peer gets neither it nor an address', () => {
    const g: TopologyGraph = graphIn('standby');
    render(<GraphTooltip graph={g} tip={{ target: { kind: 'node', id: relayIn(g).id }, x: 100, y: 100, pinned: true }} detoured={false} width={600} height={400} />);
    expect(screen.getByTestId('np-tip-wt').textContent).toBe('Standby');
    cleanup();
    const sam: GraphNode = [...g.nodes.values()].find((n) => n.cid === SAMPLE_CIDS.sam) as GraphNode;
    render(<GraphTooltip graph={g} tip={{ target: { kind: 'node', id: sam.id }, x: 100, y: 100, pinned: true }} detoured={false} width={600} height={400} />);
    expect(screen.queryByTestId('np-tip-wt')).toBeNull();
    expect(screen.queryByTestId('np-relay-address')).toBeNull();
  });
});

describe('the connection section of the panel', () => {
  it('says the connection is on WebSocket and gives the WebTransport standby its figures', () => {
    render(<ServerPathsSection graph={graphIn('standby')} />);
    expect(screen.getByTestId('np-active-transport').textContent).toBe('Connected over WebSocket.');
    const rows: HTMLElement[] = screen.getAllByTestId('np-server-path');
    expect(rows.map((r) => [r.dataset.transport, r.dataset.status])).toEqual([['c2s_web_socket', 'use'], ['web_transport', 'standby']]);
    expect(within(rows[1]).getByTestId('np-server-figures').textContent).toBe('33 ms · 0.4% loss');
    expect(within(rows[1]).getByTestId('np-relay-address').textContent).toBe(WT_RELAY_ADDRESS);
  });

  it('shows the round trip alone when the loss is not measured', () => {
    const t: WireTopology = sampleTopologyWithWebTransport(1n, 0, 'standby');
    for (const e of t.my_node.outbound_edges) if (e.edge_attributes.transport === 'web_transport') e.weight.loss_pct = null;
    render(<ServerPathsSection graph={toGraph(t)} />);
    const wt: HTMLElement | undefined = screen.getAllByTestId('np-server-path').find((r) => r.dataset.transport === 'web_transport');
    expect(within(wt as HTMLElement).getByTestId('np-server-figures').textContent).toBe('33 ms');
  });

  it('says WebTransport once the connection runs over it', () => {
    render(<ServerPathsSection graph={graphIn('active')} />);
    expect(screen.getByTestId('np-active-transport').textContent).toBe('Connected over WebTransport.');
  });

  it('gives an unreachable path no alarm while connected over another, and one once nothing is up', () => {
    const alarmed = (g: TopologyGraph): boolean[] => {
      render(<ServerPathsSection graph={g} />);
      const found: boolean[] = screen.getAllByTestId('np-server-path').filter((r) => r.dataset.status === 'failed').map((r) => r.innerHTML.includes('destructive'));
      cleanup();
      return found;
    };
    expect(alarmed(graphIn('unreachable'))).toEqual([false]);
    const down: WireTopology = sampleTopologyWithWebTransport(1n, 0, 'unreachable');
    for (const e of down.my_node.outbound_edges) if (e.edge_attributes.path_kind === 'c2s') e.edge_attributes.state = 'failed';
    const all: boolean[] = alarmed(toGraph(down));
    expect(all.length).toBeGreaterThan(1);
    expect(all).not.toContain(false);
  });

  it('gives an unreachable path no figures', () => {
    render(<ServerPathsSection graph={graphIn('unreachable')} />);
    const wt: HTMLElement | undefined = screen.getAllByTestId('np-server-path').find((r) => r.dataset.transport === 'web_transport');
    expect(wt?.dataset.status).toBe('failed');
    expect(within(wt as HTMLElement).getByTestId('np-server-figures').textContent).toMatch(/^No connection/);
  });
});

describe('the legend', () => {
  it('explains the WebTransport badge and its states', () => {
    render(<PathLegend />);
    const legend: HTMLElement = screen.getByTestId('np-legend');
    expect(legend.textContent).toContain('WebTransport edge on a relay');
    expect(screen.getByTestId('np-legend-wt').textContent).toMatch(/WebSocket first.*Standby.*Measuring.*Unreachable.*In use/s);
  });
});

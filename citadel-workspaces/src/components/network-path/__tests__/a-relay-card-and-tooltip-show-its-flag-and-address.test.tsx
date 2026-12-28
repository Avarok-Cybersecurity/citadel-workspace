/**
 * A relay's graph card shows the flag of the country its operator declared, and its tooltip names
 * that country and gives the relay's address. A relay that declared no country (Cloudflare's
 * anycast relay) has no flag and no country row, and a peer never has an address row. Both are the
 * production components, fed the graph the agent's snapshot becomes.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import { TopologyNodeCard, type TopologyFlowNode } from '../graph/TopologyNodeCard';
import { GraphTooltip } from '../graph/GraphTooltip';
import { toGraph } from '@/lib/network-path/graph';
import type { GraphNode, TopologyGraph } from '@/lib/network-path/model';
import { sampleTopology, SAMPLE_CIDS } from '@/test/network-topology-sample';

afterEach(cleanup);

const base: TopologyGraph = toGraph(sampleTopology(1n, 0));
const sampleRelay: GraphNode = [...base.nodes.values()].find((n: GraphNode): boolean => n.kind === 'transformer') as GraphNode;
const samplePeer: GraphNode = [...base.nodes.values()].find((n: GraphNode): boolean => n.cid === SAMPLE_CIDS.sam) as GraphNode;
const ours: GraphNode = { ...sampleRelay, country: 'US', address: '203.0.113.7' };
const anycast: GraphNode = { ...sampleRelay, kind: 'turn_relay', label: 'Cloudflare (nearest)', region: null, country: null, address: 'turn.cloudflare.example' };

function card(node: GraphNode): HTMLElement {
  const props: NodeProps<TopologyFlowNode> = {
    id: node.id, type: 'topology', data: { node, onPath: false, dimmed: false, chosen: false, phone: false },
    selected: false, dragging: false, draggable: false, selectable: false, deletable: false, isConnectable: false,
    zIndex: 0, positionAbsoluteX: 0, positionAbsoluteY: 0,
  };
  const { container } = render(<ReactFlowProvider><TopologyNodeCard {...props} /></ReactFlowProvider>);
  return container;
}

function tooltip(node: GraphNode): HTMLElement {
  const graph: TopologyGraph = { ...base, nodes: new Map([...base.nodes, [node.id, node]]) };
  render(<GraphTooltip graph={graph} tip={{ target: { kind: 'node', id: node.id }, x: 100, y: 100, pinned: true }} detoured={false} width={600} height={400} />);
  return screen.getByTestId('np-tooltip');
}

describe('a relay on the network path graph', () => {
  it('shows its flag on its card, named for a screen reader and on hover', () => {
    const flag: HTMLElement = within(card(ours)).getByRole('img', { name: 'United States' });
    // Both, not either: a screen reader reads the label, a pointer shows the title (and Windows draws letters).
    expect([flag.getAttribute('aria-label'), flag.getAttribute('title')]).toEqual(['United States', 'United States']);
    expect(flag.textContent).toBe('\u{1F1FA}\u{1F1F8}');
  });

  it('names its country and gives its address in its tooltip', () => {
    const tip: HTMLElement = tooltip(ours);
    expect(tip.textContent).toContain('Country\u{1F1FA}\u{1F1F8}United States');
    expect(within(tip).getByRole('img', { name: 'United States' })).toBeTruthy();
    expect(within(tip).getByTestId('np-relay-address').textContent).toBe('203.0.113.7');
  });

  it('shows no flag and no country for a relay that declared none, and still its address', () => {
    expect(within(card(anycast)).queryByTestId('np-country-flag')).toBeNull();
    cleanup();
    const tip: HTMLElement = tooltip(anycast);
    expect(within(tip).queryByTestId('np-country-flag')).toBeNull();
    expect(tip.textContent).not.toContain('Country');
    expect(within(tip).getByTestId('np-relay-address').textContent).toBe('turn.cloudflare.example');
  });

  it('gives a peer no flag and no address', () => {
    expect(within(card(samplePeer)).queryByTestId('np-country-flag')).toBeNull();
    cleanup();
    expect(within(tooltip(samplePeer)).queryByTestId('np-relay-address')).toBeNull();
  });
});

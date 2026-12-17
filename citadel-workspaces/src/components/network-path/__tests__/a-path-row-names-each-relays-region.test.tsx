/**
 * The path list names each relay hop with the region the agent reported for it (from the relay's
 * own config: inventory.json for ours, the admin's entry for a workspace server) and shows nothing
 * where none was reported. The row is the production component; the hops are the agent's shape.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { PathRowItem } from '../panel/PathRowItem';
import { toGraph } from '@/lib/network-path/graph';
import type { GraphNode } from '@/lib/network-path/model';
import type { PathRowView } from '@/lib/network-path/selection';
import { sampleTopology, SAMPLE_CIDS } from '@/test/network-topology-sample';

afterEach(cleanup);

function rowVia(relays: { label: string; region: string | null }[]): PathRowView {
  const nodes: GraphNode[] = [...toGraph(sampleTopology(1n, 0)).nodes.values()];
  const relay: GraphNode = nodes.find((n: GraphNode): boolean => n.kind === 'transformer') as GraphNode;
  const peer: GraphNode = nodes.find((n: GraphNode): boolean => n.cid === SAMPLE_CIDS.sam) as GraphNode;
  const hops: GraphNode[] = relays.map((r, i: number): GraphNode => ({ ...relay, id: `relay-${i}`, kind: 'turn_relay', label: r.label, region: r.region }));
  return {
    place: 1, key: 'k', category: 'owned_relay', status: 'ok', inUse: true, pinned: false, down: false,
    metrics: { rttMs: null, jitterMs: null, lossPct: null, throughputKbps: null, rank: null, cost: 'operated' },
    breaches: null, hops: [...hops, peer], transports: ['turn_udp'], action: null,
  };
}

describe('a path row', () => {
  it('names each relay with the region it reports, and gives none a region it did not report', () => {
    render(<ul><PathRowItem row={rowVia([{ label: 'Avarok relay 1', region: 'US East' }, { label: 'Office TURN', region: null }])} onAct={null} refusal={null} /></ul>);
    const hops: string = screen.getByTestId('np-path-row').textContent ?? '';
    expect(hops).toContain('Avarok relay 1 (US East)');
    expect(hops).toMatch(/Office TURN(?! \()/);
  });
});

/**
 * The path list names each relay hop with the region, flag and address the agent reported for it
 * (from the relay's own config: inventory.json for ours, the admin's entry for a workspace server)
 * and shows nothing where none was reported. The row is the production component; the hops are the
 * agent's shape.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { PathRowItem } from '../panel/PathRowItem';
import { toGraph } from '@/lib/network-path/graph';
import type { GraphNode } from '@/lib/network-path/model';
import type { PathRowView } from '@/lib/network-path/selection';
import { sampleTopology, SAMPLE_CIDS } from '@/test/network-topology-sample';

afterEach(cleanup);

type RelayFacts = Pick<GraphNode, 'label' | 'region'> & Partial<Pick<GraphNode, 'country' | 'address'>>;

function rowVia(relays: RelayFacts[]): PathRowView {
  const nodes: GraphNode[] = [...toGraph(sampleTopology(1n, 0)).nodes.values()];
  const relay: GraphNode = nodes.find((n: GraphNode): boolean => n.kind === 'transformer') as GraphNode;
  const peer: GraphNode = nodes.find((n: GraphNode): boolean => n.cid === SAMPLE_CIDS.sam) as GraphNode;
  const hops: GraphNode[] = relays.map((r: RelayFacts, i: number): GraphNode => ({ ...relay, country: null, address: null, ...r, id: `relay-${i}`, kind: 'turn_relay' }));
  return {
    place: 1, key: 'k', category: 'owned_relay', status: 'ok', inUse: true, pinned: false, down: false, failure: null,
    metrics: { rttMs: null, jitterMs: null, lossPct: null, throughputKbps: null, rank: null, cost: 'operated' },
    breaches: null, breach: null, hops: [...hops, peer], transports: 'TURN-UDP', action: null,
  };
}

describe('a path row', () => {
  it('names each relay with the region it reports, and gives none a region it did not report', () => {
    render(<ul><PathRowItem row={rowVia([{ label: 'Avarok relay 1', region: 'US East' }, { label: 'Office TURN', region: null }])} onAct={null} refusal={null} /></ul>);
    const hops: string = screen.getByTestId('np-path-row').textContent ?? '';
    expect(hops).toContain('Avarok relay 1 (US East)');
    expect(hops).toMatch(/Office TURN(?! \()/);
  });

  it('shows each relay\'s flag and address, and no flag for one that declared no country', () => {
    const ours: RelayFacts = { label: 'Avarok relay 1', region: 'US East', country: 'US', address: '203.0.113.7' };
    const anycast: RelayFacts = { label: 'Cloudflare (nearest)', region: null, country: null, address: 'turn.cloudflare.example' };
    render(<ul><PathRowItem row={rowVia([ours, anycast])} onAct={null} refusal={null} /></ul>);
    const flags: HTMLElement[] = screen.getAllByRole('img', { name: 'United States' });
    expect(flags).toHaveLength(1);
    expect([flags[0].getAttribute('aria-label'), flags[0].getAttribute('title')]).toEqual(['United States', 'United States']);
    expect(flags[0].textContent).toBe('\u{1F1FA}\u{1F1F8}');
    expect(screen.getAllByTestId('np-relay-address').map((a: HTMLElement) => a.textContent)).toEqual(['203.0.113.7', 'turn.cloudflare.example']);
    expect(screen.getAllByTestId('np-country-flag')).toHaveLength(1);
  });
});

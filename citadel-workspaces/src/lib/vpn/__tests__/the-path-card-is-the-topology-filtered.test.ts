import { describe, expect, it } from 'vitest';
import type { VpnOfferedServer, VpnStatus } from 'citadel-internal-service-wasm-client';
import { toGraph } from '@/lib/network-path/graph';
import type { TopologyGraph } from '@/lib/network-path/model';
import { SAMPLE_CIDS, sampleTopology } from '@/test/network-topology-sample';
import { vpnPath, type VpnPathView } from '../path';
import { connectedView } from './vpn-view-fixtures';

// The sample network's peers stand in for servers: Alex is reached directly, Priya through Jordan, a volunteer.
const graph: TopologyGraph = toGraph(sampleTopology(1n, 0));
const OFFERED: VpnOfferedServer[] = [
  { cid: SAMPLE_CIDS.alex, label: 'Frankfurt', region: 'Germany', source: 'Workspace', records: 'Counts', online: true, agreed: false, new_since_agreed: false },
  { cid: SAMPLE_CIDS.priya, label: 'Lisbon', region: null, source: 'Workspace', records: 'Counts', online: true, agreed: false, new_since_agreed: false },
];
const status = (over: Partial<VpnStatus>): VpnStatus => ({ ...connectedView().status, ...over });

describe('the live path card is the session topology, filtered to the VPN connection (10 §10.5)', () => {
  it('a direct route: You, the server, the internet, with the measured round trip', () => {
    const path: VpnPathView = vpnPath(graph, status({ server: SAMPLE_CIDS.alex, relay: null }), OFFERED, null);
    expect(path.hops.map((h) => h.label)).toEqual(['You', 'Frankfurt', 'Internet']);
    expect(path.links[0]).toEqual({ pill: 'Direct · 19 ms', quality: 'good' });
    expect(path.rates).toBe('↑ 1.2 Mbit/s  ↓ 18.4 Mbit/s');
    expect(path.spoken).toBe('You, then Frankfurt, then the internet. 19 milliseconds to the server. Sending 1.2, receiving 18.4 megabits per second.');
  });

  it('through a volunteer relay: the relay is named by its topology node and wears the ribbon', () => {
    const path: VpnPathView = vpnPath(graph, status({ server: SAMPLE_CIDS.priya, relay: SAMPLE_CIDS.jordan }), OFFERED, null);
    expect(path.hops).toEqual([
      { kind: 'me', label: 'You', volunteer: false },
      { kind: 'relay', label: 'Jordan (volunteer)', volunteer: true },
      { kind: 'server', label: 'Lisbon', volunteer: false },
      { kind: 'internet', label: 'Internet', volunteer: false },
    ]);
    expect(path.links.slice(0, 2).map((l) => l.pill)).toEqual(['22 ms', '48 ms']);
    expect(path.spoken).toContain('You, then Jordan (volunteer) as relay, then Lisbon, then the internet. 22 milliseconds to the relay.');
  });

  it('a relay the snapshot has no node for is "a relay", never a guessed name', () => {
    const path: VpnPathView = vpnPath(graph, status({ server: SAMPLE_CIDS.alex, relay: 777n }), OFFERED, null);
    expect(path.hops[1]).toEqual({ kind: 'relay', label: 'a relay', volunteer: false });
    expect(path.links[0].pill).toBeNull();
  });

  it('a failed link is drawn failed', () => {
    const path: VpnPathView = vpnPath(graph, status({ server: SAMPLE_CIDS.priya, relay: null }), OFFERED, null);
    expect(path.links[0].quality).toBe('failed');
  });

  it('while off it draws the path that would be used, as candidates with no figures', () => {
    const path: VpnPathView = vpnPath(graph, { ...status({}), state: 'Off', server: null }, OFFERED, SAMPLE_CIDS.alex);
    expect(path.hops.map((h) => h.label)).toEqual(['You', 'Frankfurt', 'Internet']);
    expect(path.links.every((l) => l.quality === 'candidate' && l.pill === null)).toBe(true);
    expect(path.rates).toBeNull();
    expect(path.spoken).toBe('If turned on: You, then Frankfurt, then the internet.');
  });

  it('with no graph yet it still names the hops it knows and claims no figure', () => {
    const path: VpnPathView = vpnPath(null, status({ server: SAMPLE_CIDS.alex }), OFFERED, null);
    expect(path.links[0]).toEqual({ pill: 'Direct', quality: 'good' });
  });
});

describe('the quiet line after the route changed says where, never why', () => {
  it('names the relay by its node, else "a relay", else direct', async () => {
    const { relayName } = await import('../path');
    expect(relayName(graph, SAMPLE_CIDS.jordan)).toBe('Now through Jordan (volunteer).');
    expect(relayName(graph, 777n)).toBe('Now through a relay.');
    expect(relayName(graph, null)).toBe('Now direct.');
  });
});

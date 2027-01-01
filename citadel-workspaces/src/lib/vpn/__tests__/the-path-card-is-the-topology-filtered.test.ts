import { describe, expect, it } from 'vitest';
import type { VpnOfferedServer } from 'citadel-internal-service-wasm-client';
import { toGraph } from '@/lib/network-path/graph';
import type { TopologyGraph } from '@/lib/network-path/model';
import { SAMPLE_CIDS, sampleTopology } from '@/test/network-topology-sample';
import type { Carrier, ReportedPath } from '../live';
import { changedTo, previewPath, reportedPath, type VpnPathView } from '../path';

// The sample network's peers stand in for servers: Alex is reached directly, Priya through Jordan, a volunteer.
const graph: TopologyGraph = toGraph(sampleTopology(1n, 0));
const OFFERED: VpnOfferedServer[] = [
  { cid: SAMPLE_CIDS.alex, label: 'Frankfurt', region: 'Germany', source: 'Workspace', records: 'Counts', states: { on: false, days: 30 }, records_due: null, online: true, agreed: false, new_since_agreed: false },
  { cid: SAMPLE_CIDS.priya, label: 'Lisbon', region: null, source: 'Workspace', records: 'Counts', states: { on: false, days: 30 }, records_due: null, online: true, agreed: false, new_since_agreed: false },
];
const JORDAN: Carrier = { kind: 'contact', cid: SAMPLE_CIDS.jordan };
const path = (carrier: Carrier): ReportedPath => ({ shown: 'path', carrier, sinceMs: 0, rttMs: 23, rates: { sentBps: 1_200_000, receivedBps: 18_400_000 } });

describe('the live path card is the session topology, filtered to the VPN connection (10 §10.5)', () => {
  it('a direct route: You, the server, the internet, with the measured round trip', () => {
    const drawn: VpnPathView = reportedPath(graph, path({ kind: 'direct' }), SAMPLE_CIDS.alex, OFFERED);
    expect(drawn.hops.map((h) => h.label)).toEqual(['You', 'Frankfurt', 'Internet']);
    expect(drawn.links[0]).toEqual({ pill: 'Direct · 23 ms', quality: 'good' });
    expect(drawn.rates).toBe('↑ 1.2 Mbit/s  ↓ 18.4 Mbit/s');
    expect(drawn.spoken).toBe('You, then Frankfurt, then the internet. 23 milliseconds to the server. Sending 1.2, receiving 18.4 megabits per second.');
  });

  it('through a volunteer relay: the relay is named by its topology node and wears the ribbon', () => {
    const drawn: VpnPathView = reportedPath(graph, path(JORDAN), SAMPLE_CIDS.priya, OFFERED);
    expect(drawn.hops).toEqual([
      { kind: 'me', label: 'You', volunteer: false },
      { kind: 'relay', label: 'Jordan (volunteer)', volunteer: true },
      { kind: 'server', label: 'Lisbon', volunteer: false },
      { kind: 'internet', label: 'Internet', volunteer: false },
    ]);
    expect(drawn.links.slice(0, 2).map((l) => l.pill)).toEqual(['22 ms', '48 ms']);
    expect(drawn.spoken).toContain('You, then Jordan (volunteer) as relay, then Lisbon, then the internet. 23 milliseconds to the server.');
  });

  it('a contact the snapshot has no node for is "a contact", never a guessed name', () => {
    const drawn: VpnPathView = reportedPath(graph, path({ kind: 'contact', cid: 777n }), SAMPLE_CIDS.alex, OFFERED);
    expect(drawn.hops[1]).toEqual({ kind: 'relay', label: 'a contact', volunteer: false });
    expect(drawn.links[0].pill).toBeNull();
  });

  it('a failed link is drawn failed', () => {
    const drawn: VpnPathView = reportedPath(graph, path({ kind: 'direct' }), SAMPLE_CIDS.priya, OFFERED);
    expect(drawn.links[0].quality).toBe('failed');
  });

  it('while off it draws the path that would be used, as candidates with no figures', () => {
    const drawn: VpnPathView = previewPath(OFFERED, SAMPLE_CIDS.alex);
    expect(drawn.hops.map((h) => h.label)).toEqual(['You', 'Frankfurt', 'Internet']);
    expect(drawn.links.every((l) => l.quality === 'candidate' && l.pill === null)).toBe(true);
    expect(drawn.rates).toBeNull();
    expect(drawn.spoken).toBe('If turned on: You, then Frankfurt, then the internet.');
  });

  it('with no graph yet it still names the hops it knows and claims no figure', () => {
    const drawn: VpnPathView = reportedPath(null, { ...path({ kind: 'direct' }), rttMs: null }, SAMPLE_CIDS.alex, OFFERED);
    expect(drawn.links[0]).toEqual({ pill: 'Direct', quality: 'good' });
  });
});

describe('the quiet line after the route changed says where, never why', () => {
  it('names the contact by its node, else "a contact"; a relay; or direct', () => {
    expect(changedTo(graph, JORDAN)).toBe('Now through Jordan (volunteer).');
    expect(changedTo(graph, { kind: 'contact', cid: 777n })).toBe('Now through a contact.');
    expect(changedTo(graph, { kind: 'relay' })).toBe('Now through a relay.');
    expect(changedTo(graph, { kind: 'direct' })).toBe('Now direct.');
  });
});

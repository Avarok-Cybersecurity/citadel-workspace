/** The agent draws every relay as a TURN relay and names its operator; a path over ours is "Our relays", so its pin names that kind. */
import { afterEach, describe, expect, it } from 'vitest';
import { fakeMapAgent, MAP_CID } from '@/test/network-map-fake';
import { coordinateKey, type TopologyGraph } from '../model';
import { panelView } from '../selection';
import { networkPathStore } from '../session-network';
import { SPEC } from '@/test/network-topology-sample';

afterEach(() => networkPathStore.forget(MAP_CID));

describe('a path over a relay', () => {
  it('is ours or a third party\'s by who runs the relay', () => {
    fakeMapAgent({ counts: true, now: Date.now }).follow(MAP_CID);
    const { graph, choices } = networkPathStore.get(MAP_CID);
    const rows: ReturnType<typeof panelView>['rows'] = panelView(graph as TopologyGraph, choices, coordinateKey(SPEC.sam.p), 'messaging').rows;
    const over = (label: string): string | undefined => rows.find((r) => r.hops.some((h) => h.label === label))?.category;
    expect(over('Avarok relay 1')).toBe('owned_relay');
    expect(over('Cloudflare TURN')).toBe('cloudflare_turn');
  });
});

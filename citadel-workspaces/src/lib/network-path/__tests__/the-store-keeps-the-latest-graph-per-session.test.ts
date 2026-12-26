import { describe, expect, it, vi } from 'vitest';
import { NetworkPathStore } from '../store';
import { relayRtts } from '../session-network';
import { sampleSelection, sampleTopology, SPEC } from '@/test/network-topology-sample';
import { coordinateKey } from '../model';
import type { PathChoice, PathChoices } from '../model';
import type { SessionNetwork } from '../store';
import type { WireTopology } from '../wire';

const fresh = (): { store: NetworkPathStore; refused: ReturnType<typeof vi.fn> } => {
  const refused = vi.fn<(cid: bigint, error: unknown) => void>();
  return { store: new NetworkPathStore(refused), refused };
};

describe('NetworkPathStore', () => {
  it('keeps each session apart, by bigint CID', () => {
    const { store } = fresh();
    store.ingestTopology(1n, sampleTopology(1n, 10));
    expect(store.get(1n).graph?.seq).toBe(1n);
    expect(store.get(2n).graph).toBeNull();
    expect(store.get(null).graph).toBeNull();
  });

  it('replaces with a newer snapshot and drops an older or equal one', () => {
    const { store } = fresh();
    store.ingestTopology(1n, sampleTopology(5n, 50));
    store.ingestTopology(1n, sampleTopology(4n, 40));
    expect(store.get(1n).graph?.timestamp).toBe(50);
    store.ingestTopology(1n, sampleTopology(5n, 41));
    expect(store.get(1n).graph?.timestamp).toBe(50);
    store.ingestTopology(1n, sampleTopology(6n, 60));
    expect(store.get(1n).graph?.timestamp).toBe(60);
  });

  it('reports a refused snapshot and keeps the last good graph', () => {
    const { store, refused } = fresh();
    store.ingestTopology(1n, sampleTopology(1n, 10));
    const bad: WireTopology = sampleTopology(2n, 20);
    bad.my_node.outbound_edges.push({ ...bad.my_node.outbound_edges[0], to_point: { x: 9, y: 9, z: 9 } });
    store.ingestTopology(1n, bad);
    expect(refused).toHaveBeenCalledWith(1n, expect.any(Error));
    expect(store.get(1n).graph?.seq).toBe(1n);
  });

  it('keeps a selection that arrives before the first snapshot', () => {
    const { store } = fresh();
    store.ingestSelection(1n, sampleSelection('sam', 'reliable', 'direct', [], true));
    expect(store.get(1n).choices.size).toBe(0);
    store.ingestTopology(1n, sampleTopology(1n, 10));
    expect(store.get(1n).choices.get(coordinateKey(SPEC.sam.p))?.get('messaging')?.pinned).toBe(true);
  });

  it('replaces a class selection rather than adding to it', () => {
    const { store } = fresh();
    store.ingestTopology(1n, sampleTopology(1n, 10));
    store.ingestSelection(1n, sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], false));
    store.ingestSelection(1n, sampleSelection('sam', 'unreliable', 'cloudflare_turn', ['turn'], true));
    const media: PathChoice | undefined = store.get(1n).choices.get(coordinateKey(SPEC.sam.p))?.get('media');
    expect(media?.nodeIds[1]).toBe(coordinateKey(SPEC.turn.p));
    expect(media?.pinned).toBe(true);
  });

  it('takes GetNetworkTopology\'s selections as the whole current set', () => {
    const { store } = fresh();
    store.ingestTopology(1n, sampleTopology(1n, 10));
    store.ingestSelection(1n, sampleSelection('alex', 'reliable', 'direct', [], true));
    store.ingestAnswer(1n, sampleTopology(1n, 10), [sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], false)]);
    const choices: PathChoices = store.get(1n).choices;
    expect(choices.get(coordinateKey(SPEC.alex.p))).toBeUndefined();
    expect(choices.get(coordinateKey(SPEC.sam.p))?.get('media')?.category).toBe('owned_relay');
  });

  it('tells listeners, gives a stable snapshot between changes, and forgets a session', () => {
    const { store } = fresh();
    const heard = vi.fn<() => void>();
    const off: () => void = store.subscribe(heard);
    store.ingestTopology(1n, sampleTopology(1n, 10));
    const a: SessionNetwork = store.get(1n);
    expect(store.get(1n)).toBe(a);
    expect(heard).toHaveBeenCalledTimes(1);
    store.forget(1n);
    expect(store.get(1n).graph).toBeNull();
    off();
    store.ingestTopology(1n, sampleTopology(2n, 20));
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

describe('relayRtts', () => {
  it('names each relay this device measures with its round trip, and skips a failed or unmeasured one', () => {
    const { store } = fresh();
    store.ingestTopology(1n, sampleTopology(1n, 10));
    const rtts: ReadonlyMap<string, number> = relayRtts(store.get(1n).graph);
    expect([...rtts]).toEqual(expect.arrayContaining([['Avarok relay 1', 31], ['Cloudflare TURN', 34], ['Avarok relay 2', 88]]));
    expect(rtts.has('Workspace server')).toBe(false);
    expect(relayRtts(null).size).toBe(0);
  });
});

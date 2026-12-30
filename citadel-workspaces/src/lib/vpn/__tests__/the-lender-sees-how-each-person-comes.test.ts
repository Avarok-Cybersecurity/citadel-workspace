/**
 * The card names how each person reaches this computer from the path the agent chose for their
 * unreliable traffic, never from a guess about anybody's network.
 */
import { describe, expect, it } from 'vitest';
import { toChoice, toGraph } from '@/lib/network-path/graph';
import type { PathChoice, PathChoices, TrafficClass } from '@/lib/network-path/model';
import type { SessionNetwork } from '@/lib/network-path/store';
import type { WireSelection } from '@/lib/network-path/wire';
import { sampleLinks, sampleSelection, sampleTopology, SAMPLE_CIDS } from '@/test/network-topology-sample';
import { offerSentence, type OfferUser } from '../offer-copy';
import { reachedBy } from '../offer-reach';

function network(...selections: WireSelection[]): SessionNetwork {
  const choices: Map<string, Map<TrafficClass, PathChoice>> = new Map();
  for (const s of selections) {
    const { peerId, cls, choice } = toChoice(s);
    choices.set(peerId, (choices.get(peerId) ?? new Map()).set(cls, choice));
  }
  const known: PathChoices = choices;
  return { graph: toGraph(sampleTopology(1n, 0, sampleLinks())), choices: known };
}
const user = (net: SessionNetwork, cid: bigint, name: string): OfferUser => ({ cid, name, username: name, reach: reachedBy(net, cid) });

describe('how people reach a shared connection', () => {
  it('says directly or through a relay for each', () => {
    const net: SessionNetwork = network(
      sampleSelection('sam', 'reliable', 'direct', [], false), sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], false),
      sampleSelection('priya', 'unreliable', 'direct', [], false));
    expect(offerSentence('On', [user(net, SAMPLE_CIDS.sam, 'sam'), user(net, SAMPLE_CIDS.priya, 'priya')]))
      .toBe('On. Using it now: sam through a relay and priya directly.');
  });

  it('says nothing of it while the agent has not said, or shows no such person', () => {
    const net: SessionNetwork = network(sampleSelection('sam', 'reliable', 'direct', [], false));
    expect(offerSentence('On', [user(net, SAMPLE_CIDS.sam, 'sam')])).toBe('On. Using it now: sam.');
    expect(reachedBy(net, 12345n)).toBeNull();
    expect(reachedBy({ graph: null, choices: new Map() }, SAMPLE_CIDS.sam)).toBeNull();
  });
});

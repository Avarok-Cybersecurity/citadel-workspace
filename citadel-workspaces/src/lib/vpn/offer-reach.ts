/**
 * How the people who use this computer's connection reach it now (10 §10.12): the path the agent
 * says their unreliable traffic takes, which the tunnel's packets go with. Pure.
 */
import { choiceOf, peerNodeId } from '@/lib/network-path/selection';
import type { SessionNetwork } from '@/lib/network-path/store';

export type OfferReach = 'directly' | 'relayed';

/** Null while the agent has not said. */
export function reachedBy(network: SessionNetwork, cid: bigint): OfferReach | null {
  const node: string | null = network.graph === null ? null : peerNodeId(network.graph, cid);
  const category: string | null = node === null ? null : choiceOf(network.choices, node, 'media')?.category ?? null;
  if (category === null) return null;
  return category === 'direct' ? 'directly' : 'relayed';
}

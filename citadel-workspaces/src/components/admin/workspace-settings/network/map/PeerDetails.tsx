/** A peer's paths, one tab per class, with the pins the network path dialog offers. */
import { useState } from 'react';
import { PeerPaths } from '@/components/network-path/panel/PeerPaths';
import { usePathCommands, type PathCommands } from '@/components/network-path/use-path-commands';
import type { RelayLookup } from '@/lib/ice-servers/relay-lookups';
import type { NetworkPathAgent } from '@/lib/network-path/commands';
import type { GraphNode, PathChoices, TopologyGraph, TrafficClass } from '@/lib/network-path/model';
import { relayAvailability } from '@/lib/network-path/relay-availability';
import { useRelayLookup } from '@/lib/network-path/session-network';

interface PeerDetailsProps {
  graph: TopologyGraph;
  choices: PathChoices;
  peer: GraphNode;
  cid: bigint;
  agent: NetworkPathAgent;
}

export function PeerDetails({ graph, choices, peer, cid, agent }: PeerDetailsProps): JSX.Element {
  const [cls, setCls] = useState<TrafficClass>('messaging');
  const { send, refusal, dismissRefusal }: PathCommands = usePathCommands(agent, cid, graph);
  const lookup: RelayLookup | null = useRelayLookup(cid);
  return (
    <div className="grid gap-[12px]" data-testid="node-paths">
      <PeerPaths graph={graph} choices={choices} peerId={peer.id} cls={cls} onClass={setCls} send={send} refusal={refusal} onDismissRefusal={dismissRefusal} relays={relayAvailability(graph, lookup, Date.now())} />
    </div>
  );
}

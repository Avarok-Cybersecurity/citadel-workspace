/**
 * An agent for the map of Settings → Network, at the one seam the page has with it (NetworkPathAgent):
 * it feeds the app's own store with snapshots shaped as the agent sends them, one per `follow` or
 * `refresh`, and answers a pin with a selection. Relays are `turn_relay` nodes told apart by who
 * runs them, as the agent draws them: ours, a third party's, and the workspace's own Office TURN
 * (src/test/turn-servers-fake.ts). Counters move by a fixed amount a second, so a test knows the rate.
 */
import type { ByteCount } from 'citadel-internal-service-wasm-client';
import type { NetworkPathAgent } from '@/lib/network-path/commands';
import type { PathCommand } from '@/lib/network-path/selection';
import { networkPathStore } from '@/lib/network-path/session-network';
import type { WireNode, WireTopology } from '@/lib/network-path/wire';
import { sampleSelection, sampleSelections, samplePolicy, sampleTopology, SAMPLE_CIDS, SPEC } from './network-topology-sample';

export const MAP_CID: bigint = SAMPLE_CIDS.me;

/** What each counted link moves in a second, in bytes. `srv|sam` is inside `me|srv`, as the agent counts it. */
const PER_SECOND: Readonly<Record<string, readonly [tx: number, rx: number]>> = {
  'me|srv': [1_500, 6_000], 'me|alex': [40_000, 600_000], 'me|sam': [0, 0], 'txe|sam': [150_000, 225_000], 'txe|alex': [0, 0],
};

export interface MapAgentOptions {
  /** Whether this agent counts what its links carry. */
  counts: boolean;
  /** Only this device and the workspace server: nobody connected yet. */
  alone?: boolean;
  omittedPeers?: number;
  /** The clock the agent stamps with; a test moves it. */
  now: () => number;
}

export interface FakeMapAgent extends NetworkPathAgent {
  sent: PathCommand[];
  /** While set, the agent answers nothing. */
  silent: boolean;
}

const at = (n: WireNode, name: string): boolean => n.x === SPEC[name].p.x && n.y === SPEC[name].p.y;

/** The sample's nodes as a native agent draws them. */
function asDrawn(n: WireNode): WireNode {
  if (at(n, 'txe')) return { ...n, kind: 'turn_relay', operator: 'avarok', relay_address: 'turn1.example.net', relay_ips: ['203.0.113.7'], web_transport: { state: 'standby' }, country: 'DE' };
  if (at(n, 'txu')) return { ...n, kind: 'turn_relay', operator: 'workspace_host', label: 'Office TURN', region: 'Frankfurt', relay_address: 'turn.example.org', relay_ips: null };
  return n;
}

function snapshot(seq: bigint, opts: MapAgentOptions, startedAt: number): WireTopology {
  const now: number = opts.now();
  const seconds: number = (now - startedAt) / 1000;
  const bytes: Record<string, ByteCount> = Object.fromEntries(Object.entries(PER_SECOND).map(([link, [tx, rx]]): [string, ByteCount] =>
    [link, { tx: BigInt(Math.round(tx * seconds)), rx: BigInt(Math.round(rx * seconds)) }]));
  const t: WireTopology = { ...sampleTopology(seq, now, undefined, { policy: samplePolicy(), ...(opts.counts ? { bytes } : {}) }), omitted_peers: opts.omittedPeers ?? 0 };
  if (opts.alone !== true) return { ...t, nodes: t.nodes.map(asDrawn) };
  const server: WireNode[] = t.nodes.filter((n: WireNode): boolean => n.kind === 'workspace_server').map((n: WireNode): WireNode => ({ ...n, outbound_edges: [] }));
  return { ...t, nodes: server, my_node: { ...t.my_node, outbound_edges: t.my_node.outbound_edges.filter((e): boolean => e.edge_attributes.path_kind === 'c2s') } };
}

export function fakeMapAgent(opts: MapAgentOptions): FakeMapAgent {
  let seq: bigint = 0n;
  const startedAt: number = opts.now();
  const feed = (): void => {
    seq += 1n;
    networkPathStore.ingestAnswer(MAP_CID, snapshot(seq, opts, startedAt), opts.alone === true ? [] : sampleSelections());
  };
  const agent: FakeMapAgent = {
    sent: [], silent: false,
    follow: (): (() => void) => { if (!agent.silent) feed(); return (): void => undefined; },
    refresh: async (): Promise<void> => { if (agent.silent) throw new Error('the agent did not answer'); feed(); },
    askRelays: async (): Promise<void> => undefined,
    send: async (_cid: bigint, command: PathCommand): Promise<void> => {
      agent.sent.push(command);
      if (command.kind === 'pin') networkPathStore.ingestSelection(MAP_CID, sampleSelection('sam', command.cls === 'messaging' ? 'reliable' : 'unreliable', command.category, command.category === 'owned_relay' ? ['txe'] : [], true));
    },
  };
  return agent;
}

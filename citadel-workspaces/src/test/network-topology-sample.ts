/**
 * The approved mockup's sample network in the agent's generated wire shape: me, the workspace
 * server, two of our relays, Cloudflare TURN, a volunteer and three peers, with the agent's routes
 * to each peer named on the edges they cross. For tests and the harness only; `sampleTopology` takes
 * link overrides so a scenario can fail or degrade one.
 */
import type {
  ByteCount, ClassBreaches, Coordinate, CostClass, EdgeMetadata, EdgePathKind, EdgeState, EdgeTransport, LinkWeight, NatBehaviour, NodeKind, NodeOperator,
  NodePlatform, PathCategory, PathPolicyReport, PathSelection, PathWarning, SelectionReason, TrafficClassReport, UsageClass,
} from 'citadel-internal-service-wasm-client';
import type { WireNode, WireTopology } from '@/lib/network-path/wire';

interface Spec { p: Coordinate; kind: NodeKind; label: string; nat: NatBehaviour; platform: NodePlatform; region: string | null; operator: NodeOperator | null; cid: bigint | null }

export const SAMPLE_CIDS: Readonly<{ me: bigint; alex: bigint; sam: bigint; priya: bigint; jordan: bigint }> = {
  me: 1001n, alex: 2002n, sam: 3003n, priya: 4004n, jordan: 5005n,
};

const P = (x: number, y: number, z: number): Coordinate => ({ x, y, z });
const S = (p: Coordinate, kind: NodeKind, label: string, nat: NatBehaviour, platform: NodePlatform, region: string | null, operator: NodeOperator | null, cid: bigint | null): Spec =>
  ({ p, kind, label, nat, platform, region, operator, cid });
// The server and relays carry `unknown` as the agent sends them (topology/nodes.rs: no NAT is
// measured for a node this device dials at its public address).
export const SPEC: Readonly<Record<string, Spec>> = {
  me: S(P(80, 340, 0), 'me', 'This Mac', 'cone', 'native_macos', null, null, SAMPLE_CIDS.me),
  srv: S(P(80, 80, 1), 'workspace_server', 'Workspace server', 'unknown', 'hosted', 'EU-Central', 'workspace_host', null),
  txe: S(P(540, 40, 1), 'transformer', 'Avarok relay 1', 'unknown', 'relay_turn', 'EU-West', 'avarok', null),
  txu: S(P(660, 640, 1), 'transformer', 'Avarok relay 2', 'unknown', 'relay_turn', 'US-East', 'avarok', null),
  turn: S(P(300, 640, 1), 'turn_relay', 'Cloudflare TURN', 'unknown', 'relay_turn', 'Anycast', 'third_party', null),
  jordan: S(P(500, 470, 1), 'volunteer', 'Jordan (volunteer)', 'cone', 'native_linux', null, null, SAMPLE_CIDS.jordan),
  alex: S(P(900, 200, 2), 'peer', 'Alex', 'cone', 'native_windows', null, null, SAMPLE_CIDS.alex),
  sam: S(P(900, 340, 2), 'peer', 'Sam', 'symmetric', 'browser', null, null, SAMPLE_CIDS.sam),
  priya: S(P(900, 480, 2), 'peer', 'Priya', 'symmetric', 'native_linux', null, null, SAMPLE_CIDS.priya),
};

const PENALTY: Readonly<Record<CostClass, number>> = { free: 0, operated: 10, third_party_metered: 20, server_metered: 40 };
/** The agent's formula (DESIGN.md §2.5), so the sample ranks as the agent would. */
export const W = (rtt_ms: number, jitter_ms: number, loss_pct: number, throughput_kbps: number, cost: CostClass): LinkWeight => ({
  rtt_ms, jitter_ms, loss_pct, throughput_kbps, cost: { class: cost, policy_cost_weight: 1 }, samples: 24, age_ms: 400, source: 'measured',
  rank: Math.round(rtt_ms + 2 * jitter_ms + 500 * -Math.log(1 - loss_pct / 100) + PENALTY[cost]),
});
/** A link with nothing measured: what a failed attempt leaves. */
export const DOWN: LinkWeight = { cost: { class: 'free', policy_cost_weight: 1 }, samples: 0, age_ms: 0, source: 'measured', rank: null };

type RouteSpec = readonly [routeId: number, peer: keyof typeof SAMPLE_CIDS, hop: number, hops: number];
/** `transport_known`: false where the agent cannot tell; null as an agent from before it was said leaves it; true when left out. */
export type LinkAttrs = Pick<EdgeMetadata, 'transport' | 'transport_known' | 'path_kind' | 'state' | 'in_use_by'> & { routes: RouteSpec[] };
const A = (transport: EdgeTransport, path_kind: EdgePathKind, state: EdgeState, in_use_by: UsageClass[], routes: RouteSpec[]): LinkAttrs =>
  ({ transport, path_kind, state, in_use_by, routes });

export type Link = readonly [string, string, LinkWeight, LinkAttrs];

export function sampleLinks(): Link[] {
  return [
    ['me', 'srv', W(28, 3, 0, 6000, 'free'), A('c2s_web_socket', 'c2s', 'active', ['c2s'], [[4, 'sam', 1, 2], [10, 'priya', 1, 2]])],
    ['me', 'alex', W(19, 2, 0.1, 42000, 'free'), A('quic_hole_punched_udp', 'direct', 'active', ['p2p_control', 'msg', 'file'], [[5, 'alex', 1, 1]])],
    ['me', 'sam', W(41, 4, 0.2, 24000, 'free'), A('quic_hole_punched_udp', 'direct', 'active', ['p2p_control', 'msg', 'file'], [[1, 'sam', 1, 1]])],
    ['me', 'priya', DOWN, A('quic_hole_punched_udp', 'direct', 'failed', [], [[7, 'priya', 1, 1]])],
    ['me', 'txe', W(31, 3, 0.1, 18000, 'operated'), A('turn_udp', 'turn', 'active', ['media'], [[2, 'sam', 1, 2], [6, 'alex', 1, 2]])],
    ['txe', 'sam', W(53, 9, 0.8, 12000, 'operated'), A('turn_udp', 'turn', 'active', ['media'], [[2, 'sam', 2, 2]])],
    ['txe', 'alex', W(44, 4, 0.2, 16000, 'operated'), A('turn_udp', 'turn', 'active', ['media'], [[6, 'alex', 2, 2]])],
    ['me', 'turn', W(34, 4, 0.2, 20000, 'third_party_metered'), A('turn_udp', 'turn', 'standby', [], [[3, 'sam', 1, 2]])],
    ['turn', 'sam', W(63, 11, 1.1, 10000, 'third_party_metered'), A('turn_udp', 'turn', 'standby', [], [[3, 'sam', 2, 2]])],
    ['srv', 'sam', W(92, 18, 1.4, 3000, 'server_metered'), A('server_relay', 'server_relay', 'standby', [], [[4, 'sam', 2, 2]])],
    ['srv', 'priya', W(96, 22, 3.2, 1500, 'server_metered'), A('server_relay', 'server_relay', 'standby', [], [[10, 'priya', 2, 2]])],
    ['me', 'jordan', W(22, 3, 0.2, 30000, 'free'), A('quic_hole_punched_udp', 'peer_relay', 'active', ['p2p_control', 'msg', 'file', 'media'], [[8, 'priya', 1, 2]])],
    ['jordan', 'priya', W(48, 6, 0.3, 11000, 'free'), A('quic_hole_punched_udp', 'peer_relay', 'active', ['p2p_control', 'msg', 'file', 'media'], [[8, 'priya', 2, 2]])],
    ['me', 'txu', W(88, 6, 0.3, 15000, 'operated'), A('turn_udp', 'turn', 'candidate', [], [[9, 'priya', 1, 2]])],
    ['txu', 'priya', W(52, 8, 0.6, 9000, 'operated'), A('turn_tcp', 'turn', 'candidate', [], [[9, 'priya', 2, 2]])],
  ];
}

function metadata(a: LinkAttrs, bytes: ByteCount | null): EdgeMetadata {
  const relayed: boolean = a.path_kind !== 'direct' && a.path_kind !== 'c2s';
  return {
    transport: a.transport, transport_known: a.transport_known === undefined ? true : a.transport_known, path_kind: a.path_kind, state: a.state, in_use_by: [...a.in_use_by],
    routes: a.routes.map(([route_id, peer, hop, hops]) => ({ route_id, peer_cid: SAMPLE_CIDS[peer], hop, hops })),
    e2e_encrypted: true, hop_security: a.path_kind === 'c2s' ? 'citadel_c2s_session' : relayed ? 'none_relay_sees_ciphertext' : 'citadel_p2p_quic',
    hop_operator_learns: { endpoint_ips: true, payload_readable: false }, since_ms: 12_000n,
    failure: a.state === 'failed' ? 'PunchFailed' : null, bytes,
  };
}

/**
 * A policy as the agent states it, here the SDK's owner default (path_ranking.rs, quality_floor.rs)
 * so the sample reads like a real session. Test data only: the UI never holds a default.
 */
export function samplePolicy(): PathPolicyReport {
  return {
    opportunistic_upgrade: false,
    classes: [
      { traffic_class: 'reliable', order: ['direct', 'volunteer', 'owned_relay', 'cloudflare_turn', 'server_relay'], floor: { max_rtt_ms: 400, max_loss_pct: 5, max_jitter_ms: 200 } },
      { traffic_class: 'unreliable', order: ['direct', 'owned_relay', 'cloudflare_turn', 'volunteer', 'server_relay'], floor: { max_rtt_ms: 300, max_loss_pct: 2, max_jitter_ms: 30 } },
    ],
  };
}

/** A relay's address as its entry gives it, and the IPs the agent resolved it to (null: not resolved). */
export interface SampleRelayAddress { address: string; ips: string[] | null }

/** What a snapshot may carry beyond its links: the session's policy, each peer's current-route breaches, relays' addresses. */
export interface SampleExtras {
  policy?: PathPolicyReport | null;
  breaches?: { [K in 'alex' | 'sam' | 'priya']?: ClassBreaches[] };
  /** A peer's current route's figures end to end; a peer not named has none, as from an agent of before them. */
  measured?: { [K in 'alex' | 'sam' | 'priya']?: LinkWeight };
  relays?: { [K in 'txe' | 'txu' | 'turn']?: SampleRelayAddress };
  /** Byte counters by link, as `me|srv`; a link not named has none. */
  bytes?: Readonly<Record<string, ByteCount>>;
  /** The agent run that wrote the snapshot. */
  agentInstance?: bigint;
}

/** One agent run for every sample that does not say otherwise, as one agent writes a session's snapshots. */
const SAMPLE_AGENT_INSTANCE: bigint = 7n;

export function sampleTopology(seq: bigint, timestamp: number, links: readonly Link[] = sampleLinks(), extras: SampleExtras = {}): WireTopology {
  const nodes: Record<string, WireNode> = {};
  for (const [id, s] of Object.entries(SPEC)) {
    nodes[id] = {
      ...s.p, inbound_edges: [], outbound_edges: [], kind: s.kind, label: s.label, cid: s.cid, platform: s.platform,
      nat_behaviour: s.nat, region: s.region, operator: s.operator, presence: 'online',
    };
  }
  for (const [from, to, weight, attrs] of links) {
    // Each edge once, in its source's outbound list (owner decision 6).
    nodes[from].outbound_edges.push({ from_point: SPEC[from].p, to_point: SPEC[to].p, weight: { ...weight }, edge_attributes: metadata(attrs, extras.bytes?.[`${from}|${to}`] ?? null) });
  }
  for (const peer of ['alex', 'sam', 'priya'] as const) {
    const breaches: ClassBreaches[] | undefined = extras.breaches?.[peer];
    const measured: LinkWeight | undefined = extras.measured?.[peer];
    if (breaches === undefined && measured === undefined) continue;
    nodes[peer].peer_path = { current: 'direct', upgrading: false, relayed_both: false, breaches: breaches ?? [], measured: measured ?? null };
  }
  for (const [relay, at] of Object.entries(extras.relays ?? {})) {
    if (at !== undefined) Object.assign(nodes[relay], { relay_address: at.address, relay_ips: at.ips });
  }
  const { me, ...rest } = nodes;
  return { schema_version: 1, agent_instance: extras.agentInstance ?? SAMPLE_AGENT_INSTANCE, seq, my_node: me, nodes: Object.values(rest), timestamp: BigInt(timestamp), omitted_peers: 0, policy: extras.policy ?? null };
}

/** A selection naming the sample's nodes by id; `hops` are the relays between me and the peer. */
export function sampleSelection(
  peer: keyof typeof SAMPLE_CIDS, cls: TrafficClassReport, category: PathCategory, hops: readonly string[],
  pinned: boolean, warning: PathWarning | null = null, reason: SelectionReason = pinned ? 'pinned' : 'initial',
): PathSelection {
  return {
    peer_cid: SAMPLE_CIDS[peer], peer: SPEC[peer].p, traffic_class: cls, category,
    hops: ['me', ...hops, peer].map((h: string): Coordinate => SPEC[h].p), pinned, reason, warning,
  };
}

/** The selections the mockup opens with: Sam's media over relay 1, messages direct; Alex likewise; Priya via Jordan. */
export function sampleSelections(): PathSelection[] {
  return [
    sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], false), sampleSelection('sam', 'reliable', 'direct', [], false),
    sampleSelection('alex', 'unreliable', 'owned_relay', ['txe'], false), sampleSelection('alex', 'reliable', 'direct', [], false),
    sampleSelection('priya', 'unreliable', 'volunteer', ['jordan'], false), sampleSelection('priya', 'reliable', 'volunteer', ['jordan'], false),
  ];
}

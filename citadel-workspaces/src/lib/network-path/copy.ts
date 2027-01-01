/** Every word the network path dialog shows for a value of the graph: one copy of each, keyed by the whole union. */
import type { ClassPolicy, CostClass, EdgeTransport, GraphEdge, GraphNode, NatBehaviour, NodeKind, NodePlatform, PathCategory, PathWarning, TrafficClass, UsageClass } from './model';
import type { NodeReach } from './reach';
import type { PathStatus } from './paths';
import type { RowStatus } from './selection';
import type { ServerPathStatus } from './server-paths';
import type { WtShownState } from './browser-webtransport';

export type TagTone = 'ok' | 'plain';

export interface TagCopy { label: string; tone: TagTone; detail: string }

/** A device's NAT as its connection attempts measured it. `unknown` is completed by `UNREPORTED_WHY`. */
export const NAT_COPY: Readonly<{ [K in NatBehaviour]: TagCopy }> = {
  public: { label: 'No NAT', tone: 'ok', detail: 'Measured: its own address is its public one, so nothing translates it.' },
  cone: { label: 'Cone NAT', tone: 'plain', detail: 'The same outside port for every destination: hole-punching usually works.' },
  symmetric: { label: 'Symmetric NAT', tone: 'plain', detail: 'A new outside port per destination, as on most mobile networks: relays usually carry the traffic.' },
  unknown: { label: 'Not reported yet', tone: 'plain', detail: '' },
};

/** Why a device's NAT is not known, by who it is: it is measured during a connection attempt to a peer. */
const UNREPORTED_WHY: Readonly<Record<'me' | 'other', string>> = {
  me: 'Measured during this device\'s connection attempts to peers; none has finished yet.',
  other: 'Learned when a connection attempt with it finishes. None has yet, or its device could not identify its NAT.',
};

/** What a node's tag says, from how it is reached (reach.ts). */
export function reachCopy(node: Pick<GraphNode, 'kind' | 'reach'>): TagCopy {
  const reach: NodeReach = node.reach;
  if (reach.kind === 'public_endpoint') {
    const over: string = reach.transport === null ? ' No connection to it is drawn yet.' : reach.transport === 'not_known' ? '' : ` Reached over ${TRANSPORT_COPY[reach.transport]}.`;
    return { label: 'Public endpoint', tone: 'ok', detail: `Dialled at its public address, so no NAT stands in front of it.${over}` };
  }
  const nat: TagCopy = NAT_COPY[reach.nat];
  return reach.nat === 'unknown' ? { ...nat, detail: UNREPORTED_WHY[node.kind === 'me' ? 'me' : 'other'] } : nat;
}

export const TRANSPORT_COPY: Readonly<{ [K in EdgeTransport]: string }> = {
  quic_hole_punched_udp: 'UDP (hole-punched)', turn_udp: 'TURN-UDP', turn_tcp: 'TURN-TCP', turns_tls: 'TURNS (TLS)',
  web_rtc_data_channel: 'WebRTC', c2s_tcp: 'TCP', c2s_tls: 'TLS', c2s_quic: 'QUIC', c2s_web_socket: 'WebSocket',
  c2s_browser_web_socket: 'WebSocket', server_relay: 'Server relay', stun_binding_probe: 'STUN probe', web_transport: 'WebTransport',
};

/** How a link is carried; null where the agent does not know. */
export const transportName = (edge: Pick<GraphEdge, 'transport' | 'transportKnown'>): string | null => (edge.transportKnown ? TRANSPORT_COPY[edge.transport] : null);

/** How these links are carried, each way once, leaving out what the agent does not know. */
export function transportLine(edges: readonly Pick<GraphEdge, 'transport' | 'transportKnown'>[]): string {
  const known: string[] = edges.map(transportName).filter((name: string | null): name is string => name !== null);
  return known.length === 0 ? 'through a relay' : [...new Set(known)].join(' + ');
}

export const KIND_COPY: Readonly<{ [K in NodeKind]: string }> = {
  me: 'You', peer: 'Peer', volunteer: 'Volunteer peer', workspace_server: 'Workspace server',
  turn_relay: 'Third-party TURN relay', transformer: 'Transformer (our relay)', unknown: 'Unnamed hop',
};

export const PLATFORM_COPY: Readonly<{ [K in NodePlatform]: string }> = {
  native_macos: 'macOS', native_linux: 'Linux', native_windows: 'Windows', browser: 'Browser', hosted: 'Hosted', relay_turn: 'TURN relay',
};

export const USAGE_COPY: Readonly<{ [K in UsageClass]: string }> = { c2s: 'C2S', p2p_control: 'Control', msg: 'Messages', file: 'Files', media: 'Media' };

export const COST_COPY: Readonly<{ [K in CostClass]: string }> = {
  free: 'Free', operated: 'Relay credit', third_party_metered: 'Metered', server_metered: 'Server metered',
};

export const CATEGORY_COPY: Readonly<{ [K in PathCategory]: string }> = {
  direct: 'Direct', volunteer: 'Volunteer', owned_relay: 'Our relays (VPS)', cloudflare_turn: 'Cloudflare TURN', server_relay: 'Server relay',
};

export const STATUS_COPY: Readonly<{ [K in RowStatus | 'use']: string }> = {
  use: 'In use', ok: 'Standby', candidate: 'Candidate', failed: 'Failed', floor: 'Below quality floor', detour: 'Not available here',
};

/** A relay's WebTransport edge, as its card's badge says it. */
export const WT_STATE_COPY: Readonly<{ [K in WtShownState]: string }> = {
  probing: 'Measuring', standby: 'Standby', unreachable: 'Unreachable', active: 'In use', not_in_browser: 'Not used in this browser',
};

/** Why a WebTransport edge is not used by an in-page agent in Chrome or Edge: by design, not a fault. */
export const WT_NOT_IN_BROWSER_WHY: string = 'Chrome and Edge cannot yet make a post-quantum WebTransport connection; Citadel uses WebSocket instead.';

/** A path to the workspace server, as its row's badge says it. */
export const SERVER_PATH_COPY: Readonly<{ [K in ServerPathStatus]: string }> = {
  use: 'In use', standby: 'Standby', probing: 'Measuring', failed: 'Unreachable', not_in_browser: 'Not used in this browser',
};

/** The in-use path's health, for the summary's pill. */
export const HEALTH_COPY: Readonly<{ [K in PathStatus]: string }> = {
  ok: 'Healthy', candidate: 'Connecting', failed: 'Failed', floor: 'Below quality floor',
};

export const CLASS_COPY: Readonly<{ [K in TrafficClass]: { label: string; what: string } }> = {
  messaging: { label: 'Messaging', what: 'Reliable + ordered: messages, control, files.' },
  media: { label: 'Video/Audio media', what: 'Unreliable + unordered: call audio and video.' },
};

export const MODE_COPY: Readonly<{ auto: string; manual: string; manualLost: string; stays: string }> = {
  auto: 'picks the best path and only switches when the current one fails or degrades.',
  manual: 'uses the route you chose.',
  manualLost: 'If it stops working, the best one is used until it is back.',
  stays: 'If it works, it stays: Auto only moves when the path fails or drops below the quality floor.',
};

/** Said while the server relay is chosen and a route of its own still works: a pin releases none. */
export const KEPT_ROUTE_COPY: string = `${CATEGORY_COPY.server_relay} is used once this route is no longer needed.`;

/** What the mode in force does; `overridden` is null for an agent that stays on a choice that fails. */
export function modeRule(mode: 'auto' | 'manual', overridden: boolean | null): string {
  if (mode === 'auto') return `${MODE_COPY.auto} ${MODE_COPY.stays}`;
  return overridden === null ? MODE_COPY.manual : `${MODE_COPY.manual} ${MODE_COPY.manualLost}`;
}

/** The agent's warning, as the panel's alert says it; `{peer}` and `{cls}` are filled in. */
export const WARNING_COPY: Readonly<{ [K in PathWarning]: string }> = {
  pinned_path_failing: 'The route you chose is failing. {cls} to {peer} may not get through.',
  pinned_path_below_floor: 'The route you chose is below the quality floor. {cls} to {peer} may stutter or stall.',
  no_working_alternative: 'This path is in trouble and no other path to {peer} works right now.',
  waiting_for_peer: 'Waiting for {peer} to agree to the volunteer route. {cls} stays on its current path until then.',
};

/** A node's name in a hop list: "You", or a volunteer without the "(volunteer)" a card may carry. */
export function hopName(kind: NodeKind, label: string): string {
  return kind === 'me' ? 'You' : label.replace(/ \(volunteer\)$/, '');
}

/** "Updated just now" / "Updated 4 s ago". */
export function updatedAgo(timestampMs: number, nowMs: number): string {
  const s: number = Math.max(0, Math.round((nowMs - timestampMs) / 1000));
  return s < 2 ? 'Updated just now' : `Updated ${s} s ago`;
}

/** "84 ms", "12 Mbps", or null for a figure not measured. */
export const ms = (v: number | null): string | null => (v === null ? null : `${Math.round(v)} ms`);
export const percent = (v: number | null): string | null => (v === null ? null : `${v.toFixed(1)}%`);
export const throughput = (kbps: number | null): string | null =>
  kbps === null ? null : kbps >= 1000 ? `${Number((kbps / 1000).toFixed(kbps >= 10_000 ? 0 : 1))} Mbps` : `${kbps} kbps`;

/**
 * What a tab prefers, read from the agent's policy for it. A call cannot run over the workspace
 * server yet, so its order leaves that path out. Nothing without a policy.
 */
export function orderLine(cls: TrafficClass, policy: ClassPolicy | null): string | null {
  if (policy === null || policy.order.length === 0) return null;
  const names = (order: readonly PathCategory[]): string => order.map((c: PathCategory): string => CATEGORY_COPY[c]).join(', then ');
  if (cls === 'messaging') return `Messages prefer ${names(policy.order)}.`;
  return `Calls prefer ${names(policy.order.filter((c: PathCategory): boolean => c !== 'server_relay'))}.`;
}

/**
 * Why a path's last attempt failed, in words, by the SDK's stage-failure name (`StageFailure` in
 * citadel_proto's p2p_outcome.rs and citadel_link's path.rs; a test holds this to both).
 */
export const STAGE_FAILURE_COPY: Readonly<Record<string, string>> = {
  NatIncompatible: 'both networks block a direct connection',
  SkippedByPolicy: 'not tried, as relays alone are allowed',
  NotConfigured: 'no relay is set up for this connection',
  PunchFailed: 'no direct route between the two devices opened',
  PeerUnmet: 'the other device did not take part',
  NoIceCandidates: 'this browser found no network route for a direct connection',
  AllocationFailed: 'no relay would carry this connection',
  PeerUnavailable: 'the other device had no relay to offer',
  PermissionFailed: 'the relay refused the connection',
  ProbeFailed: 'the route opened but carried nothing',
  Signalling: 'the two devices could not coordinate through the server',
  HandshakeFailed: 'the secure connection could not be set up',
  CertificateMismatch: 'something on the route intercepted the connection, so it was refused',
  AttachFailed: 'a connection was made but could not be used',
  LocalSocket: 'this device could not open a network socket',
  Timeout: 'it took too long',
  SessionGone: 'the session ended first',
  Unsupported: 'this device cannot make this kind of connection',
  Unreachable: 'the server could not be reached',
  PeerOffline: 'the other device is offline',
};

/** "No connection", with why when the agent named a known reason; never the name itself. */
export function noConnectionLine(failure: string | null): string {
  const why: string | undefined = failure === null ? undefined : STAGE_FAILURE_COPY[failure];
  return why === undefined ? 'No connection' : `No connection: ${why}`;
}

/** What else is said of a link that did not open while another way carries its traffic (detour.ts). */
export const DETOUR_COPY: string = 'Traffic goes another way, which is normal on mobile and company networks.';

/**
 * Why a measured WebTransport path to the workspace failed, in words, by the agent's probe stage
 * (`ProbeStage` in the agent's kernel/web_transport/measure.rs; a test holds this to it).
 */
export const PROBE_STAGE_COPY: Readonly<Record<string, string>> = {
  Dial: 'the relay could not be reached over WebTransport',
  Echo: 'the relay answered, but nothing came back through it',
};

/** A failed server path: the headline in words, and the agent's own reason, for Details only. */
export interface ServerPathFailure {
  readonly line: string;
  readonly details: string | null;
}

/** The agent reports "<stage>: <reason>" (standby.rs); the stage becomes words, the reason stays out of the headline. */
export function serverPathFailure(failure: string | null): ServerPathFailure {
  if (failure === null) return { line: 'No connection', details: null };
  const parts: RegExpExecArray | null = /^(\w+): ([\s\S]+)$/.exec(failure);
  const why: string | undefined = parts === null ? undefined : PROBE_STAGE_COPY[parts[1]];
  if (why === undefined || parts === null) return { line: 'No connection', details: failure };
  return { line: `No connection: ${why}`, details: parts[2] };
}

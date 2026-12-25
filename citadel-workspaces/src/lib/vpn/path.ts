/**
 * The live path card's content (10 §10.5): the session's topology graph (lib/network-path, the
 * store that exists) filtered to the VPN connection, left to right: You, the relay if there is
 * one, the server, the internet. Pure.
 *
 * A relay is named by its node in the snapshot and nowhere else; with no node it is "a relay". The
 * server is named by the offered list. A link's figure is shown only when it was measured.
 */
import type { VpnOfferedServer, VpnStatus } from 'citadel-internal-service-wasm-client';
import type { GraphEdge, GraphNode, TopologyGraph } from '@/lib/network-path/model';
import { serverLabel } from './state';
import { STATE_COPY } from './copy';

export type HopKind = 'me' | 'relay' | 'server' | 'internet';
export type LinkQuality = 'good' | 'poor' | 'failed' | 'candidate';

export interface PathHop {
  kind: HopKind;
  label: string;
  /** A member relaying as a volunteer: the card wears the VOLUNTEER ribbon. */
  volunteer: boolean;
}

export interface PathLink {
  /** "Direct · 23 ms", "84 ms", "Direct", or null when there is nothing to say. */
  pill: string | null;
  quality: LinkQuality;
}

export interface VpnPathView {
  hops: readonly PathHop[];
  /** links[i] joins hops[i] and hops[i + 1]. */
  links: readonly PathLink[];
  /** Under the graph, in tabular figures; null while off. */
  rates: string | null;
  /** The card's text equivalent, always in the page. */
  spoken: string;
}

export const PATH_COPY = {
  you: 'You',
  aRelay: 'a relay',
  aServer: 'a server',
  internet: 'Internet',
  direct: 'Direct',
  rates: (up: string, down: string): string => `↑ ${up}  ↓ ${down}`,
} as const;

/** Bits per second as Mbit/s with one decimal. u64 arrives as a BigInt: converted first. */
export function mbits(bps: bigint | number): string {
  return `${(Number(bps) / 1_000_000).toFixed(1)} Mbit/s`;
}

function nodeByCid(graph: TopologyGraph | null, cid: bigint | null): GraphNode | null {
  if (graph === null || cid === null) return null;
  for (const n of graph.nodes.values()) if (n.kind !== 'me' && n.cid === cid) return n;
  return null;
}

/** The quiet line after the route changed: the relay named by its node, or "a relay", or direct. Says no reason. */
export function relayName(graph: TopologyGraph | null, relay: bigint | null): string {
  return relay === null ? STATE_COPY.nowDirect : STATE_COPY.nowThrough(relayLabel(graph, relay));
}

/** A relay's name from its node in the snapshot; "a relay" when the snapshot has none. */
export function relayLabel(graph: TopologyGraph | null, relay: bigint): string {
  return nodeByCid(graph, relay)?.label ?? PATH_COPY.aRelay;
}

function edgeBetween(graph: TopologyGraph | null, a: GraphNode | null, b: GraphNode | null): GraphEdge | null {
  if (graph === null || a === null || b === null) return null;
  for (const e of graph.edges.values()) {
    if ((e.source === a.id && e.target === b.id) || (e.source === b.id && e.target === a.id)) return e;
  }
  return null;
}

function linkOf(edge: GraphEdge | null, direct: boolean, live: boolean): PathLink {
  const quality: LinkQuality = !live ? 'candidate' : edge?.state === 'failed' ? 'failed' : edge?.state === 'degraded' ? 'poor' : 'good';
  const rtt: number | null = edge?.metrics.rttMs ?? null;
  const figure: string | null = rtt === null ? null : `${Math.round(rtt)} ms`;
  const pill: string | null = direct ? (figure === null ? PATH_COPY.direct : `${PATH_COPY.direct} · ${figure}`) : figure;
  return { pill: live ? pill : null, quality };
}

/** What the card draws for `status`. While off it draws the path that would be used, as candidates. */
export function vpnPath(graph: TopologyGraph | null, status: VpnStatus, offered: readonly VpnOfferedServer[], candidate: bigint | null): VpnPathView {
  const live: boolean = status.state !== 'Off' && status.server !== null;
  const serverCid: bigint | null = live ? status.server : candidate;
  const me: GraphNode | null = graph?.nodes.get(graph.meId) ?? null;
  const relayNode: GraphNode | null = live ? nodeByCid(graph, status.relay) : null;
  const serverNode: GraphNode | null = nodeByCid(graph, serverCid);
  const hops: PathHop[] = [{ kind: 'me', label: PATH_COPY.you, volunteer: false }];
  const links: PathLink[] = [];
  if (live && status.relay !== null) {
    hops.push({ kind: 'relay', label: relayNode?.label ?? PATH_COPY.aRelay, volunteer: relayNode?.kind === 'volunteer' });
    links.push(linkOf(edgeBetween(graph, me, relayNode), false, live));
    links.push(linkOf(edgeBetween(graph, relayNode, serverNode), false, live));
  } else {
    links.push(linkOf(edgeBetween(graph, me, serverNode), true, live));
  }
  hops.push({ kind: 'server', label: serverLabel(offered, serverCid) ?? PATH_COPY.aServer, volunteer: false }, { kind: 'internet', label: PATH_COPY.internet, volunteer: false });
  links.push({ pill: null, quality: live ? 'good' : 'candidate' });
  const rates: string | null = live ? PATH_COPY.rates(mbits(status.sent_bps), mbits(status.received_bps)) : null;
  return { hops, links, rates, spoken: spoken(hops, links, status, live) };
}

function spoken(hops: readonly PathHop[], links: readonly PathLink[], status: VpnStatus, live: boolean): string {
  const names: string[] = hops.map((h: PathHop): string => (h.kind === 'me' ? 'You' : h.kind === 'relay' ? `${h.label} as relay` : h.kind === 'internet' ? 'the internet' : h.label));
  const route: string = `${names[0]}, then ${names.slice(1).join(', then ')}.`;
  if (!live) return `If turned on: ${route}`;
  const first: string | null = links[0]?.pill?.match(/(\d+) ms/)?.[1] ?? null;
  const to: string = hops[1].kind === 'relay' ? 'the relay' : 'the server';
  const rtt: string = first === null ? '' : ` ${first} milliseconds to ${to}.`;
  const rate = (bps: bigint): string => (Number(bps) / 1_000_000).toFixed(1);
  return `${route}${rtt} Sending ${rate(status.sent_bps)}, receiving ${rate(status.received_bps)} megabits per second.`;
}

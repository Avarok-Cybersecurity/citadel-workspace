/**
 * The path card's drawing (10 §10.5), left to right: You, the contact or relay the agent reported
 * if there is one, the server, the internet. Pure; which path it is comes from live.ts.
 *
 * A contact is named by its node in the session's topology graph (lib/network-path) and nowhere
 * else; with no node it is "a contact". The server is named by the offered list. A figure is shown
 * only when it was measured.
 */
import type { VpnOfferedServer } from 'citadel-internal-service-wasm-client';
import type { GraphEdge, GraphNode, TopologyGraph } from '@/lib/network-path/model';
import { serverLabel } from './state';
import type { Carrier, ReportedPath } from './live';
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
  /** Under the graph, in tabular figures; null where they were not measured. */
  rates: string | null;
  /** The card's text equivalent, always in the page. */
  spoken: string;
}

export const PATH_COPY = {
  you: 'You',
  aRelay: 'a relay',
  aContact: 'a contact',
  aServer: 'a server',
  internet: 'Internet',
  direct: 'Direct',
  rates: (up: string, down: string): string => `↑ ${up}  ↓ ${down}`,
  directly: 'Connected directly',
  goesThrough: (name: string): string => `Goes through ${name}`,
} as const;

/** Bits per second as megabits, with one decimal. */
const megabits = (bps: number): string => (bps / 1_000_000).toFixed(1);

function nodeByCid(graph: TopologyGraph | null, cid: bigint | null): GraphNode | null {
  if (graph === null || cid === null) return null;
  for (const n of graph.nodes.values()) if (n.kind !== 'me' && n.cid === cid) return n;
  return null;
}

/** Who carries the tunnel, in words; null when nobody stands between. */
export function carrierLabel(graph: TopologyGraph | null, carrier: Carrier): string | null {
  if (carrier.kind === 'direct') return null;
  return carrier.kind === 'relay' ? PATH_COPY.aRelay : contactLabel(graph, carrier.cid);
}

export function contactLabel(graph: TopologyGraph | null, cid: bigint | null): string {
  return nodeByCid(graph, cid)?.label ?? PATH_COPY.aContact;
}

/** The quiet line after the agent reported another path. Says no reason. */
export function changedTo(graph: TopologyGraph | null, carrier: Carrier): string {
  const through: string | null = carrierLabel(graph, carrier);
  return through === null ? STATE_COPY.nowDirect : STATE_COPY.nowThrough(through);
}

function edgeBetween(graph: TopologyGraph | null, a: GraphNode | null, b: GraphNode | null): GraphEdge | null {
  if (graph === null || a === null || b === null) return null;
  for (const e of graph.edges.values()) {
    if ((e.source === a.id && e.target === b.id) || (e.source === b.id && e.target === a.id)) return e;
  }
  return null;
}

const quality = (edge: GraphEdge | null): LinkQuality => (edge?.state === 'failed' ? 'failed' : edge?.state === 'degraded' ? 'poor' : 'good');
const figure = (rttMs: number | null): string | null => (rttMs === null ? null : `${Math.round(rttMs)} ms`);

const YOU: PathHop = { kind: 'me', label: PATH_COPY.you, volunteer: false };
const INTERNET: PathHop = { kind: 'internet', label: PATH_COPY.internet, volunteer: false };
const serverHop = (offered: readonly VpnOfferedServer[], cid: bigint | null): PathHop => ({ kind: 'server', label: serverLabel(offered, cid) ?? PATH_COPY.aServer, volunteer: false });

/** The server that would be used: no path, no figure. */
export function previewPath(offered: readonly VpnOfferedServer[], candidate: bigint | null): VpnPathView {
  const hops: PathHop[] = [YOU, serverHop(offered, candidate), INTERNET];
  const link: PathLink = { pill: null, quality: 'candidate' };
  return { hops, links: [link, link], rates: null, spoken: `If turned on: ${route(hops)}` };
}

export function reportedPath(graph: TopologyGraph | null, path: ReportedPath, server: bigint | null, offered: readonly VpnOfferedServer[]): VpnPathView {
  const me: GraphNode | null = graph?.nodes.get(graph.meId) ?? null;
  const serverNode: GraphNode | null = nodeByCid(graph, server);
  const contact: GraphNode | null = path.carrier.kind === 'contact' ? nodeByCid(graph, path.carrier.cid) : null;
  const through: string | null = carrierLabel(graph, path.carrier);
  const between: PathHop[] = through === null ? [] : [{ kind: 'relay', label: through, volunteer: contact?.kind === 'volunteer' }];
  const hops: PathHop[] = [YOU, ...between, serverHop(offered, server), INTERNET];
  const measured: string | null = figure(path.rttMs);
  const leg = (edge: GraphEdge | null): PathLink => ({ pill: figure(edge?.metrics.rttMs ?? null), quality: quality(edge) });
  const carried: PathLink[] = through === null
    ? [{ pill: measured === null ? PATH_COPY.direct : `${PATH_COPY.direct} · ${measured}`, quality: quality(edgeBetween(graph, me, serverNode)) }]
    : [leg(edgeBetween(graph, me, contact)), leg(edgeBetween(graph, contact, serverNode))];
  const rates: string | null = path.rates === null ? null : PATH_COPY.rates(`${megabits(path.rates.sentBps)} Mbit/s`, `${megabits(path.rates.receivedBps)} Mbit/s`);
  const said: string = path.rates === null ? '' : ` Sending ${megabits(path.rates.sentBps)}, receiving ${megabits(path.rates.receivedBps)} megabits per second.`;
  const delay: string = path.rttMs === null ? '' : ` ${Math.round(path.rttMs)} milliseconds to the server.`;
  return { hops, links: [...carried, { pill: null, quality: 'good' }], rates, spoken: `${route(hops)}${delay}${said}` };
}

function route(hops: readonly PathHop[]): string {
  const names: string[] = hops.map((h: PathHop): string => (h.kind === 'relay' ? `${h.label} as relay` : h.kind === 'internet' ? 'the internet' : h.label));
  return `${names.join(', then ')}.`;
}

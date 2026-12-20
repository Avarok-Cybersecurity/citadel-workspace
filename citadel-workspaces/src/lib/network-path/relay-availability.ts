/**
 * What the Network path dialog says about relays, from the session's last relay lookup and whether
 * the agent lists any relay. Found live: a call listed only its direct path and nothing said why no
 * relay was there. Never silent when relays are missing; nothing to say when they are present and
 * the last lookup gave them. Pure.
 */
import type { RelayLookup } from '@/lib/ice-servers/relay-lookups';
import type { GraphNode, TopologyGraph } from './model';

const RELAY_KINDS: ReadonlySet<GraphNode['kind']> = new Set<GraphNode['kind']>(['transformer', 'turn_relay']);

/** Whether the agent lists any relay server (ours or Cloudflare's) for this session. */
export function listsRelays(graph: TopologyGraph): boolean {
  return [...graph.nodes.values()].some((n: GraphNode): boolean => RELAY_KINDS.has(n.kind));
}

/** "12 s ago", "3 min ago", "2 h ago". */
export function ago(atMs: number, nowMs: number): string {
  const s: number = Math.max(0, Math.round((nowMs - atMs) / 1000));
  if (s < 90) return `${s} s ago`;
  const min: number = Math.round(s / 60);
  return min < 90 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
}

/** Why the lookup gave no relays, in words. Null when it gave some. */
export function whyNoRelays(lookup: RelayLookup, nowMs: number): string | null {
  const when: string = ago(lookup.atMs, nowMs);
  switch (lookup.kind) {
    case 'given': return lookup.count === 0 ? `the workspace sent an empty relay list (${when})` : null;
    case 'not_configured': return `none configured for this workspace (${lookup.reason}, ${when})`;
    case 'refused': return `the workspace refused the request (${lookup.reason}, ${when})`;
    case 'unreachable':
      if (lookup.cause === 'timed_out') return `relay list could not be fetched (timed out ${when})`;
      if (lookup.cause === 'connection_lost') return `relay list could not be fetched (the connection to the agent was lost ${when})`;
      return `relay list could not be fetched (${lookup.reason}, ${when})`;
  }
}

export interface RelayAvailability {
  /** `missing`: the agent lists no relay; `stale`: it lists some, but the last lookup gave none. */
  tone: 'missing' | 'stale';
  text: string;
}

export function relayAvailability(graph: TopologyGraph, lookup: RelayLookup | null, nowMs: number): RelayAvailability | null {
  const listed: boolean = listsRelays(graph);
  const why: string | null = lookup === null ? null : whyNoRelays(lookup, nowMs);
  if (listed) return why === null ? null : { tone: 'stale', text: `Last relay lookup failed: ${why}. The agent keeps the relays it was given.` };
  if (lookup === null) return { tone: 'missing', text: 'Relays unavailable: none listed, and this window has not asked the workspace for them.' };
  if (why === null && lookup.kind === 'given') {
    return { tone: 'missing', text: `Relays unavailable: the workspace gave ${lookup.count} relay${lookup.count === 1 ? '' : 's'} ${ago(lookup.atMs, nowMs)}, but the agent lists none.` };
  }
  return { tone: 'missing', text: `Relays unavailable: ${why ?? 'unknown'}` };
}

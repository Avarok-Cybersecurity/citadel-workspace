/** Every word Settings → Network's map and its details say, and how a live figure is written. */
import { CATEGORY_COPY, KIND_COPY, USAGE_COPY } from './copy';
import type { ConnectionView } from './connections';
import type { GraphNode, NodeOperator, PathCategory, UsageClass } from './model';
import type { Traffic } from './traffic';

export const MAP_COPY = {
  title: "This device's connections",
  what: "What this device connects to for your account, live. Other members' traffic isn't shown.",
  unreported: "This version of your Citadel agent doesn't report how much it sends and receives.",
  stale: 'Your Citadel agent has stopped answering. This is the last it reported.',
  waitingTitle: 'No network map yet',
  waiting: "Your Citadel agent hasn't reported its connections. They appear here as soon as it does.",
  noPeers: 'No peers yet. People you connect with appear here, each with the path their traffic takes.',
  omitted: (n: number): string => `${n} more ${n === 1 ? 'peer is' : 'peers are'} connected than the map draws. The rates leave ${n === 1 ? 'it' : 'them'} out.`,
  gone: 'This is no longer one of your connections.',
  carriesNothing: 'None of your connections go through it right now.',
  standsBy: 'Standby',
  server: 'Holds your workspace and connects its members',
} as const;

/** "0 kbps", "0.4 kbps", "310 kbps", "4.8 Mbps". */
export function rateText(kbps: number): string {
  if (kbps >= 1_000) return `${(kbps / 1_000).toFixed(kbps >= 10_000 ? 0 : 1)} Mbps`;
  return `${kbps >= 10 ? Math.round(kbps) : Number(kbps.toFixed(1))} kbps`;
}

const UNKNOWN: Readonly<Record<Exclude<Traffic['kind'], 'rate'>, string>> = { unreported: 'Not reported', uncounted: 'Not counted', measuring: 'Measuring…', silent: 'Unknown' };

/** One direction of `traffic` in words; what is not known says so, and is never a zero. */
export function trafficText(traffic: Traffic, way: 'up' | 'down'): string {
  return traffic.kind === 'rate' ? rateText(traffic.rate[way]) : UNKNOWN[traffic.kind];
}

const NAME_AT_MOST: number = 18;

/** A link's caption on the map, naming whose traffic it is, as two lines may run side by side: only while something crosses it. */
export function captionOf(far: GraphNode, traffic: Traffic): string | null {
  if (traffic.kind !== 'rate' || traffic.rate.up + traffic.rate.down < 0.5) return null;
  const name: string = far.label.length > NAME_AT_MOST ? `${far.label.slice(0, NAME_AT_MOST - 1)}…` : far.label;
  return `${name}  ↓ ${rateText(traffic.rate.down)}  ↑ ${rateText(traffic.rate.up)}`;
}

const OPERATOR_COPY: Readonly<Record<NodeOperator, string>> = {
  avarok: 'Citadel relay', third_party: 'Third-party relay', workspace_host: "This workspace's TURN server", self_hosted: 'Self-hosted relay',
};

/** What a node is, by who runs it where that says more than its kind. */
export function nodeKindText(n: GraphNode): string {
  if (n.kind === 'transformer') return OPERATOR_COPY.avarok;
  if (n.kind === 'turn_relay') return n.operator === null ? 'Relay' : OPERATOR_COPY[n.operator];
  if (n.kind === 'workspace_server') return MAP_COPY.server;
  return n.kind === 'me' ? 'This device' : KIND_COPY[n.kind];
}

/** "Direct", or "Messages: Direct · Calls: Our relays (VPS)" when they differ. */
export function connectionText(c: ConnectionView): string {
  if (c.node.kind === 'workspace_server') return MAP_COPY.server;
  const messages: PathCategory | undefined = c.categories.get('messaging');
  const calls: PathCategory | undefined = c.categories.get('media');
  if (messages === undefined && calls === undefined) return 'No path yet';
  if (messages === undefined || calls === undefined || messages === calls) return CATEGORY_COPY[(messages ?? calls) as PathCategory];
  return `Messages: ${CATEGORY_COPY[messages]} · Calls: ${CATEGORY_COPY[calls]}`;
}

export const usesText = (uses: readonly UsageClass[]): string => (uses.length === 0 ? MAP_COPY.standsBy : uses.map((u: UsageClass): string => USAGE_COPY[u]).join(', '));

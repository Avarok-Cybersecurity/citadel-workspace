/**
 * What the chat header's route says about a connection. Its own module, loaded
 * with the chat: the peer list, which is on the landing path, needs only the
 * path names in path-copy.ts.
 */
import type { SupervisorPhase } from '@/types/agent-supervisor';
import type { PeerPathReport } from '@/types/ice-servers';
import type { ChosenRoute } from '@/lib/network-path/chosen-route';
import { CONNECTION_PATH_COPY } from './path-copy';
import { routeDetail } from './route-copy';

export const CHAT_PATH_COPY: Readonly<{
  relayed: string; upgrading: string; reconnecting: string; healing: string; degraded: string;
  measuring: string; measuringWhy: string; notConnected: string; notConnectedWhy: string; pausedWhy: string;
}> = {
  relayed: 'Relayed',
  measuring: 'Measuring…',
  measuringWhy: 'The agent has not said yet how this connection travels',
  notConnected: 'Not connected',
  notConnectedWhy: 'No link to this person right now; the network path shows what is known',
  pausedWhy: 'This connection is paused; the network path shows what is known',
  upgrading: 'Messages go through the server while a direct connection is set up',
  reconnecting: 'Reconnecting…',
  healing: 'The agent is bringing this connection back',
  degraded: 'A direct connection could not be restored; messages go through a relay',
};

/**
 * Which way messages travel: each kind has its own icon, and only "reconnecting" asks for attention.
 * "measuring" is a link with no path reported yet; "idle" is no link (offline or paused).
 */
export type ChatPathKind = 'direct' | 'relayed' | 'reconnecting' | 'measuring' | 'idle';

/** The chat header's short label for a connection's path. */
export interface ChatPathLabel {
  text: string;
  /** Why it reads as it does; null when the label says it all. */
  tooltip: string | null;
  kind: ChatPathKind;
  /** A workspace member volunteers this relayed path: shown with the green heart. */
  volunteer?: true;
  /** The person chose the route (chosenRouteLabel). */
  chosen?: true;
}

/** A route the person chose: the same words in the chat header, the call window and the panel. */
export const CHOSEN_ROUTE_COPY: Readonly<{ chosen: string; lost: string; back: string; why: string }> = {
  chosen: 'Route chosen by you',
  lost: 'Your chosen route stopped working. Using the best one until it is back.',
  back: 'Back to automatic',
  why: 'Citadel uses this choice until you go back to automatic.',
};

/** `label` while the person's choice is in force; what a link without a route is doing comes first. */
export function chosenRouteLabel(label: ChatPathLabel, route: ChosenRoute | null): ChatPathLabel {
  if (route === null || (label.kind !== 'direct' && label.kind !== 'relayed')) return label;
  const tooltip: string = route.overridden ? CHOSEN_ROUTE_COPY.lost : `${label.text}. ${CHOSEN_ROUTE_COPY.why}`;
  return { ...label, text: CHOSEN_ROUTE_COPY.chosen, tooltip, chosen: true };
}

export const VOLUNTEER_PATH_COPY: Readonly<{ chip: (name: string) => string; anyone: string; why: (name: string) => string; whyAnyone: string }> = {
  chip: (name: string): string => `Via ${name} (volunteer)`,
  anyone: 'Via a volunteer',
  why: (name: string): string => `${name} is volunteering their connection. Your messages are end-to-end encrypted. ${name} forwards them without being able to read them, but can see that you're connected.`,
  whyAnyone: "A workspace member is volunteering their connection. Your messages are end-to-end encrypted. They forward them without being able to read them, but can see that you're connected.",
};

/**
 * A relayed label for a path a workspace member volunteers, naming them by `nameOf` (the roster):
 * "Via Sam (volunteer)", explained. Any other label is returned as it was, and so is what a
 * supervising agent says, which comes first.
 */
export function withVolunteer(label: ChatPathLabel, route: PeerPathReport | null, nameOf: (cid: bigint) => string): ChatPathLabel {
  if (label.kind !== 'relayed' || route?.path !== 'peer_relay' || route.upgrading) return label;
  const via: bigint | null = route.via ?? null;
  const name: string | null = via === null ? null : nameOf(via);
  return name === null
    ? { text: VOLUNTEER_PATH_COPY.anyone, tooltip: VOLUNTEER_PATH_COPY.whyAnyone, kind: 'relayed', volunteer: true }
    : { text: VOLUNTEER_PATH_COPY.chip(name), tooltip: VOLUNTEER_PATH_COPY.why(name), kind: 'relayed', volunteer: true };
}

const RECONNECTING: ChatPathLabel = { text: CHAT_PATH_COPY.reconnecting, tooltip: CHAT_PATH_COPY.healing, kind: 'reconnecting' };

/**
 * "Direct", or "Relayed" for a TURN or server-relay path. While an upgrade is
 * under way the tooltip says so; a relay that will stay says which relay, and
 * the round trip when the agent measured one (a direct path's tooltip is that alone).
 * What a supervising agent says comes first: "Reconnecting…" while it heals the
 * link, and "Relayed" when it gave up on a direct path.
 */
export function chatPathLabel(route: PeerPathReport | null, supervisor: SupervisorPhase | null): ChatPathLabel | null {
  if (supervisor === 'healing') return RECONNECTING;
  if (supervisor === 'degraded') return { text: CHAT_PATH_COPY.relayed, tooltip: CHAT_PATH_COPY.degraded, kind: 'relayed' };
  if (route === null) return null;
  if (route.path === 'direct') {
    const rtt: string | null = route.rtt_ms === undefined || route.rtt_ms === null ? null : routeDetail(route);
    return { text: CONNECTION_PATH_COPY.direct, tooltip: rtt, kind: 'direct' };
  }
  const tooltip: string = route.upgrading ? CHAT_PATH_COPY.upgrading : routeDetail(route);
  return { text: CHAT_PATH_COPY.relayed, tooltip, kind: 'relayed' };
}

/** What the conversation's link is doing, as the header knows it. */
export interface ChatLinkState {
  paused: boolean;
  connected: boolean;
}

/**
 * The header's path chip, which is always there in a direct chat: the way into the network path
 * dialog must not depend on a report arriving. It was shown only while connected AND a path was
 * known, so a reconnect that left the pair with no path (recover-route.ts) took the chip away while
 * the header still said "Online". What the agent says while it supervises still comes first.
 */
export function headerPathLabel(link: ChatLinkState, route: PeerPathReport | null, supervisor: SupervisorPhase | null): ChatPathLabel {
  if (supervisor === 'healing') return RECONNECTING;
  // The presence already says "Paused"; the chip says what that means for the link.
  if (link.paused) return { text: CHAT_PATH_COPY.notConnected, tooltip: CHAT_PATH_COPY.pausedWhy, kind: 'idle' };
  if (!link.connected) return { text: CHAT_PATH_COPY.notConnected, tooltip: CHAT_PATH_COPY.notConnectedWhy, kind: 'idle' };
  return chatPathLabel(route, supervisor) ?? { text: CHAT_PATH_COPY.measuring, tooltip: CHAT_PATH_COPY.measuringWhy, kind: 'measuring' };
}

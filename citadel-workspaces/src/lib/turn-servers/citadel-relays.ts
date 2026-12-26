/**
 * The relays Citadel provides, as Settings → Network lists them, from the session's relay grant.
 * Only a relay's name and region are read: its URLs, username and credential never leave this
 * function. Pure.
 *
 * The grant holds one entry per way of reaching a server (UDP, TCP, TLS), because an agent tries
 * them one by one: entries that name the same relay are one server here.
 *
 * Which is ours: the server names each of our relays with a region ("Avarok relay 1", "US East")
 * and the third-party one with a label and no region (citadel-workspace-types/src/ice.rs).
 */
import type { IceServer } from 'citadel-workspace-client-ts';

/**
 * A relay as the card shows it: the generated entry's region and rank, never its credentials, a
 * label that is never empty, and who runs it (our Transformer VPS relays carry a region).
 */
export type CitadelRelayView = Required<Pick<IceServer, 'region' | 'priority'>> & {
  label: string;
  operator: 'citadel' | 'third_party';
};

export const UNNAMED_RELAY: string = 'Unnamed relay';

/** What tells one server from another: the name it is given, or for one with none, its host. */
function identityOf(server: IceServer, label: string): string {
  if (label !== UNNAMED_RELAY) return `named ${label}`;
  return `host ${/^turns?:(\[[^\]]*\]|[^:?]*)/.exec(server.urls[0] ?? '')?.[1] ?? ''}`;
}

export function citadelRelayViews(servers: readonly IceServer[]): CitadelRelayView[] {
  const relays: Map<string, CitadelRelayView> = new Map();
  for (const s of servers) {
    const label: string = typeof s.label === 'string' && s.label.length > 0 ? s.label : UNNAMED_RELAY;
    const region: string | null = typeof s.region === 'string' && s.region.length > 0 ? s.region : null;
    const id: string = identityOf(s, label);
    const known: CitadelRelayView | undefined = relays.get(id);
    const priorities: number[] = [known?.priority, s.priority].filter((n: number | null | undefined): n is number => typeof n === 'number');
    relays.set(id, {
      label,
      region: known?.region ?? region,
      operator: (known?.region ?? region) === null ? 'third_party' : 'citadel',
      priority: priorities.length === 0 ? null : Math.min(...priorities),
    });
  }
  // By name within a rank: the grant's own order differs by member, to spread them over the servers.
  return [...relays.values()].sort((a: CitadelRelayView, b: CitadelRelayView): number => (a.priority ?? 256) - (b.priority ?? 256) || a.label.localeCompare(b.label));
}

export function relaySubtitle(relay: CitadelRelayView): string {
  return relay.operator === 'citadel'
    ? `${relay.region ?? ''} · TURN server`
    : 'Third-party TURN · fallback when Avarok relays are unreachable';
}

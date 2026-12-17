/**
 * The relays Citadel provides, as Settings → Network lists them, from the session's relay grant.
 * Only a relay's name and region are read: its URLs, username and credential never leave this
 * function. Pure.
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

export function citadelRelayViews(servers: readonly IceServer[]): CitadelRelayView[] {
  return servers
    .map((s: IceServer): CitadelRelayView => {
      const region: string | null = typeof s.region === 'string' && s.region.length > 0 ? s.region : null;
      return {
        label: typeof s.label === 'string' && s.label.length > 0 ? s.label : UNNAMED_RELAY,
        region,
        operator: region === null ? 'third_party' : 'citadel',
        priority: typeof s.priority === 'number' ? s.priority : null,
      };
    })
    .sort((a: CitadelRelayView, b: CitadelRelayView): number => (a.priority ?? 256) - (b.priority ?? 256));
}

export function relaySubtitle(relay: CitadelRelayView): string {
  return relay.operator === 'citadel'
    ? `${relay.region ?? ''} · Transformer VPS`
    : 'Third-party TURN · fallback when Avarok relays are unreachable';
}

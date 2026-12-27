/**
 * What the chat header's status line says about the peer: a dot and a word. Presence reads as quiet
 * text (only the dot is coloured); "Paused", your own choice, outranks presence and is amber.
 */
import { MessagingLayerType } from '@/types/messaging-layer';
import type { PeerPresence } from '@/lib/p2p';
import { PAUSE_COPY } from '@/lib/p2p-pause/pause-copy';

export interface StatusDisplay {
  text: string;
  /** The dot's class; undefined when `customColor` paints it. */
  color?: string;
  textColor: string;
  customColor?: string;
}

/** A peer's own status text is theirs to write, and a header has room for this much of it. */
export const CUSTOM_STATUS_MAX: number = 24;

const QUIET: string = 'text-muted-foreground';
const OFFLINE: StatusDisplay = { text: 'Offline', color: 'bg-muted-foreground', textColor: QUIET };
const ONLINE: StatusDisplay = { text: 'Online', color: 'bg-success', textColor: QUIET };

function clipped(text: string): string {
  return text.length > CUSTOM_STATUS_MAX ? `${text.slice(0, CUSTOM_STATUS_MAX - 1)}…` : text;
}

export function getStatusDisplay(
  presence: PeerPresence | null,
  connected: boolean,
  registered: boolean
): StatusDisplay | null {
  // A live link says the peer is reachable, which outranks a stale Online/Offline; what the peer chose
  // to say about themselves (Away, their own status) stays theirs while the link is up.
  const peerSet: boolean = presence?.status === MessagingLayerType.Away || presence?.status === MessagingLayerType.CustomState;
  if (connected && !peerSet) return ONLINE;
  // `registered` is true for every peer you can have a conversation with, so it must not
  // short-circuit presence (Away, Offline and custom statuses were once displayed nowhere). It only
  // decides what "we know nothing" looks like. No presence at all: the honest label is none.
  if (presence === null) return null;
  switch (presence.status) {
    case MessagingLayerType.Online:
      return ONLINE;
    case MessagingLayerType.Away:
      return { text: 'Away', color: 'bg-warning', textColor: QUIET };
    case MessagingLayerType.Offline:
      return OFFLINE;
    case MessagingLayerType.CustomState:
      return {
        text: clipped(presence.customText || 'Custom'),
        color: presence.customColor ? undefined : 'bg-primary',
        textColor: QUIET,
        customColor: presence.customColor,
      };
    default:
      return registered ? OFFLINE : { ...OFFLINE, text: 'Not connected' };
  }
}

const HERE_OFFLINE: StatusDisplay = { ...OFFLINE, text: 'You’re offline' };

export interface StatusFacts { readonly paused: boolean; readonly deviceOnline: boolean; readonly presence: PeerPresence | null; readonly connected: boolean; readonly registered: boolean }

/** The status line's presence, with your own pause, then this device being offline, ahead of anything the peer said. */
export function statusLineOf({ paused, deviceOnline, presence, connected, registered }: StatusFacts): StatusDisplay | null {
  if (paused) return { text: PAUSE_COPY.statusLabel, color: 'bg-warning', textColor: 'text-warning-emphasis' };
  if (!deviceOnline) return HERE_OFFLINE;
  return getStatusDisplay(presence, connected, registered);
}

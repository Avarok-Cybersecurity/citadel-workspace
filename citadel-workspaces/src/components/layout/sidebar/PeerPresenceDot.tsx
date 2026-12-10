/**
 * A contact's presence on their avatar: the dot, and the words a screen reader is given for it.
 *
 * One implementation for every row that shows a contact (PeerListRow, the member row), so the two
 * cannot come to disagree about what a colour means. Render it inside a `relative` avatar box.
 */
import type { P2pPathReport } from 'citadel-workspace-client-ts';
import { connectionPathLabel } from '@/lib/ice-servers/path-copy';
import { PAUSE_COPY } from '@/lib/p2p-pause/pause-copy';

export interface PeerPresence {
  /** True, false, or null when no poll has landed: null is "not known yet", never "Offline". */
  readonly isOnline: boolean | null;
  /** True, false, or null when the check did not answer in time. */
  readonly isConnected: boolean | null;
  /** How the connection travels, as the agent reported it; null when it has not. */
  readonly connectionPath: P2pPathReport | null;
  /** Paused outranks presence: the link is down because the user chose it. */
  readonly paused: boolean;
}

interface ShownPresence { readonly color: string; readonly label: string; readonly path: string | null }

function shown({ isOnline, isConnected, connectionPath, paused }: PeerPresence): ShownPresence {
  const color: string = paused ? 'bg-muted-foreground'
    : isConnected === true ? 'bg-success'
    : isOnline === true ? 'bg-warning'
    : isOnline === false ? 'bg-destructive'
    : 'bg-muted-foreground';
  const label: string = paused ? PAUSE_COPY.statusLabel
    : isConnected === true ? 'Connected'
    : isOnline === true ? 'Online'
    : isOnline === false ? 'Offline'
    : 'Presence not known yet';
  // Only a live connection has a path worth naming; a stale one would mislead.
  const path: string | null = !paused && isConnected === true ? connectionPathLabel(connectionPath) : null;
  return { color, label, path };
}

/** The presence in words: "Connected, via relay", "Offline". For a label that has to carry it too. */
export function presenceWords(presence: PeerPresence): string {
  const { label, path }: ShownPresence = shown(presence);
  return path === null ? label : `${label}, ${path}`;
}

/** The presence in words, for a screen reader: where the row's reading order wants it. */
export function PresenceWords(presence: PeerPresence): JSX.Element {
  // Colour alone would carry the meaning, which fails WCAG 1.4.1.
  return <span className="sr-only">{presenceWords(presence)}</span>;
}

/** The dot; `announce` also puts the words beside it, for a row that reads them first. */
export function PeerPresenceDot(props: PeerPresence & { readonly announce: boolean }): JSX.Element {
  const { color, label, path }: ShownPresence = shown(props);
  return (
    <>
      <div
        className={`absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-surface ${color}`}
        title={path === null ? label : `${label} · ${path}`}
        data-connection-path={props.isConnected === true ? props.connectionPath ?? undefined : undefined}
        data-testid="peer-presence-dot"
      />
      {props.announce && <PresenceWords {...props} />}
    </>
  );
}

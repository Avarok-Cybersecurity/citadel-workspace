/**
 * What a peer connection's reported path is called on screen. One copy of each
 * string, read by the peer row, the chat header and their tests. Which relay
 * carries it is route-copy.ts, loaded with the chat: this is on the landing path.
 */
import type { P2pPathReport } from 'citadel-workspace-client-ts';

/** The path alone, for a row that knows nothing of the relay. */
export const CONNECTION_PATH_COPY: Readonly<Record<P2pPathReport, string>> = {
  direct: 'Direct',
  turn: 'Relayed via a TURN relay',
  server_relay: 'Via workspace server',
  peer_relay: 'Via a workspace member',
};

export function connectionPathLabel(path: P2pPathReport | null): string | null {
  return path === null ? null : CONNECTION_PATH_COPY[path];
}

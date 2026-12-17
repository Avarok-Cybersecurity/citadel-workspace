/**
 * The relay servers a call's media open carries to the agent.
 *
 * A connection's relay credentials are the ones its PeerConnect or
 * PeerConnectAccept carried, and they expire within the hour. A call placed
 * later sent none, so the agent looked for a path with no usable relay, and on
 * a network that lets only a relay through (a VPN, a corporate firewall) the
 * call could never start. Each MediaOpen therefore carries this session's
 * current servers, from the same source PeerConnect uses.
 *
 * Registered once by the WebSocket service's module set, which owns that
 * source; asking before then is a wiring fault, and says so.
 */
import type { PeerTurnConfig } from 'citadel-workspace-client-ts';
import type { TurnSource } from './peer-connect-turn';

let registered: TurnSource | null = null;

export function registerCallRelaySource(source: TurnSource): void {
  registered = source;
}

/** This session's relay servers for a media open, or null when it has none. */
export async function callRelayFor(cid: bigint): Promise<PeerTurnConfig | null> {
  if (registered === null) throw new Error('no relay source is registered for calls');
  return registered(cid);
}

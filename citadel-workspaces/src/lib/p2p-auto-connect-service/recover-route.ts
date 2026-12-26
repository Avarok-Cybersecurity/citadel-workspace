/**
 * A connected pair whose path this window never heard, asked of the agent once.
 *
 * The path arrives with PeerConnectSuccess and each PeerPathChangedNotification. A window that
 * marks a pair connected without either -- the agent kept the link through a reconnect of this
 * window ("already connected", resetConnectionState), or a peer's re-dial cleared the record and
 * re-made it (incoming-connect.ts) -- holds a connection with no path, and nothing ever sends one
 * until the path changes. The chat header said nothing about the path then, and the way into the
 * network path dialog vanished with it. The agent's current selection for the pair says the same
 * thing the notifications would, so it is asked for here.
 */
import type { PathCategory, PathSelection } from 'citadel-internal-service-wasm-client';
import type { P2pPathReport } from 'citadel-workspace-client-ts';
import type { PeerPathReport } from '@/types/ice-servers';

export interface RouteRecoveryIO {
  /** The agent's current path selections for this session; rejects when it cannot say. */
  selections: (sessionCid: bigint) => Promise<readonly Pick<PathSelection, 'peer_cid' | 'traffic_class' | 'category'>[]>;
  /** False when the pair is no longer connected here: nothing is written. */
  record: (sessionCid: bigint, peerCid: bigint, route: PeerPathReport) => boolean;
}

const REPORTED: Readonly<Record<PathCategory, P2pPathReport>> = {
  direct: 'direct',
  server_relay: 'server_relay',
  volunteer: 'peer_relay',
  owned_relay: 'turn',
  cloudflare_turn: 'turn',
};

/** The messaging path the agent chose for `peerCid`, as a path report; null when it chose none. */
export function routeOfSelections(selections: readonly Pick<PathSelection, 'peer_cid' | 'traffic_class' | 'category'>[], peerCid: bigint): PeerPathReport | null {
  const chosen: Pick<PathSelection, 'category'> | undefined = selections.find((s) => s.peer_cid === peerCid && s.traffic_class === 'reliable');
  return chosen === undefined ? null : { path: REPORTED[chosen.category], upgrading: false };
}

/** One question per pair at a time: every header showing the chat asks through here. */
const asking: Set<string> = new Set<string>();

export async function recoverRoute(io: RouteRecoveryIO, sessionCid: bigint, peerCid: bigint): Promise<boolean> {
  const key: string = `${sessionCid.toString()}:${peerCid.toString()}`;
  if (asking.has(key)) return false;
  asking.add(key);
  try {
    const route: PeerPathReport | null = routeOfSelections(await io.selections(sessionCid), peerCid);
    return route !== null && io.record(sessionCid, peerCid, route);
  } finally {
    asking.delete(key);
  }
}

/**
 * This session's live path to a peer, for the chat header.
 *
 * Re-read on a path change and on the link going up or down, so the header
 * follows the connection from "Relayed" to "Direct" (or back) as it happens.
 * A connected pair this window holds no path for is asked of the agent once
 * (recover-route.ts); until it answers the header says it is measuring.
 */
import { useEffect, useState } from 'react';
import { eventEmitter } from '@/lib/event-emitter';
import { debugLog } from '@/lib/debug-config';
import { p2pAutoConnectService } from '@/lib/p2p-auto-connect-service';
import { connectionRouteFor } from '@/lib/p2p-auto-connect-service/connection-path';
import { PATH_CHANGED_EVENT } from '@/lib/p2p-auto-connect-service/path-changes';
import { recoverRoute, type RouteRecoveryIO } from '@/lib/p2p-auto-connect-service/recover-route';
import type { PeerPathReport } from '@/types/ice-servers';

const REFRESH_EVENTS: readonly string[] = [PATH_CHANGED_EVENT, 'p2p-connection-established', 'p2p-connection-lost'];

const agentRecovery: RouteRecoveryIO = {
  selections: async (sessionCid: bigint) => (await import('@/lib/network-path/wiring')).currentSelections(sessionCid),
  record: (sessionCid: bigint, peerCid: bigint, route: PeerPathReport): boolean => p2pAutoConnectService.recordPath(sessionCid, peerCid, route),
};

/** Connected here, with no path known: the one case worth asking about. */
function pathUnknown(sessionCid: bigint, peerCid: bigint): boolean {
  const info: ReturnType<typeof p2pAutoConnectService.getPeerConnectionInfo> = p2pAutoConnectService.getPeerConnectionInfo(sessionCid, peerCid);
  return info !== null && info.route === null;
}

export function useConnectionRoute(sessionCid: bigint | null, peerCid: bigint): PeerPathReport | null {
  const [route, setRoute] = useState<PeerPathReport | null>(() => connectionRouteFor(sessionCid, peerCid));
  useEffect(() => {
    const refresh = (): void => {
      setRoute(connectionRouteFor(sessionCid, peerCid));
      if (sessionCid === null || !pathUnknown(sessionCid, peerCid)) return;
      // The answer arrives as a path change, which this listens for.
      recoverRoute(agentRecovery, sessionCid, peerCid)
        .catch((error: unknown): void => debugLog('ConnectionRoute', 'The agent did not say how this connection travels', error));
    };
    refresh();
    const offs: (() => void)[] = REFRESH_EVENTS.map((event: string) => eventEmitter.on(event, refresh));
    return (): void => { for (const off of offs) off(); };
  }, [sessionCid, peerCid]);
  return route;
}

/**
 * Settings → Network as the Settings page loads it: this tab's session, the relays its grant names,
 * the round trips its agent measured, and the workspace server's TURN server requests
 * (lib/turn-servers/turn-servers-wire.ts). The I/O half; NetworkSettings draws.
 */
import { useEffect, useMemo, useState } from 'react';
import { connectionManager } from '@/lib/connection/service';
import { networkPathAgent } from '@/lib/network-path/wiring';
import { callRelayFor } from '@/lib/ice-servers/call-relay';
import type { RelayLookup } from '@/lib/ice-servers/relay-lookups';
import { whyNoRelays } from '@/lib/network-path/relay-availability';
import { useRelayLookup, useRelayRtts } from '@/lib/network-path/session-network';
import { citadelRelayViews, type CitadelRelayView } from '@/lib/turn-servers/citadel-relays';
import { workspaceTurnServersApi } from '@/lib/turn-servers/turn-servers-wire';
import type { TurnServersApi } from '@/lib/turn-servers/types';
import type { StoredSession } from '@/types/session-types';
import type { PeerTurnConfig } from 'citadel-workspace-client-ts';
import { useOpenConversation } from '@/components/layout/sidebar/use-open-conversation';
import type { NetworkMapSource } from './map/NetworkMapCard';
import { NetworkSettings } from './NetworkSettings';

function useSessionCid(): bigint | null {
  const [cid, setCid] = useState<bigint | null>(null);
  useEffect((): (() => void) => {
    let live: boolean = true;
    connectionManager.getTabSelectedSession().then(
      (session: StoredSession | null): void => { if (live) setCid(session?.cid ?? null); },
      (error: unknown): void => { console.error('[settings] the selected session could not be read', error); },
    );
    return (): void => { live = false; };
  }, []);
  return cid;
}

function useCitadelRelays(cid: bigint | null): readonly CitadelRelayView[] | undefined {
  const [relays, setRelays] = useState<readonly CitadelRelayView[] | undefined>(undefined);
  useEffect((): (() => void) | undefined => {
    if (cid === null) return undefined;
    let live: boolean = true;
    callRelayFor(cid).then(
      (config: PeerTurnConfig | null): void => { if (live) setRelays(citadelRelayViews(config?.ice_servers ?? [])); },
      (error: unknown): void => { console.error('[settings] the relay grant could not be read', error); if (live) setRelays([]); },
    );
    return (): void => { live = false; };
  }, [cid]);
  return relays;
}

export function NetworkSection(): JSX.Element {
  const cid: bigint | null = useSessionCid();
  const api: TurnServersApi | null = useMemo((): TurnServersApi | null => (cid === null ? null : workspaceTurnServersApi(cid)), [cid]);
  const lookup: RelayLookup | null = useRelayLookup(cid);
  const openConversation: (cid: string, username: string) => Promise<void> = useOpenConversation();
  // The map follows the agent's network graph, which also carries the round trips to the relays.
  const map: NetworkMapSource | null = cid === null ? null : {
    cid, agent: networkPathAgent,
    openChat: (peer): void => { void openConversation(peer.cid.toString(), peer.username); },
  };
  return <NetworkSettings relays={useCitadelRelays(cid)} rtts={useRelayRtts(cid)} whyNone={lookup === null ? null : whyNoRelays(lookup, Date.now())} api={api} map={map} />;
}

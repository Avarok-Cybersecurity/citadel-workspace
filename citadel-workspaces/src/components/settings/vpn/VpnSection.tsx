/**
 * Settings → VPN as the Settings page loads it: its own lazy chunk, reached only through
 * `__VPN__ ? lazy(() => import(this)) : null` (section-panels.tsx), so a build with the flag off
 * holds neither the chunk nor its marker (09 §9.3; scripts/check-vpn-ui-bundle.mjs). The I/O half:
 * this window's session, its workspace's name, whether it manages the network, and its network
 * graph; VpnPanel draws.
 */
import { useEffect, useState } from 'react';
import { VPN_UI_MARKER } from '../../../../scripts/vpn-flag.mjs';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { usePermission } from '@/hooks/use-permission';
import { confirms } from '@/hooks/use-permission-result';
import { getCurrentCid } from '@/lib/p2p/current-cid';
import { useSessionNetwork } from '@/lib/network-path/session-network';
import type { TopologyGraph } from '@/lib/network-path/model';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { VpnPanel } from './VpnPanel';

function useSessionCid(): bigint | null {
  const [cid, setCid] = useState<bigint | null>(null);
  useEffect((): (() => void) => {
    let live: boolean = true;
    getCurrentCid().then(
      (session: bigint | null): void => { if (live) setCid(session); },
      (error: unknown): void => { console.error('[settings] the session for VPN could not be read', error); },
    );
    return (): void => { live = false; };
  }, []);
  return cid;
}

export default function VpnSection(): JSX.Element {
  const { state } = useWorkspace();
  const managesNetwork: boolean = confirms(usePermission(WORKSPACE_ROOT_ID, 'ManageNetwork'));
  const graph: TopologyGraph | null = useSessionNetwork(useSessionCid()).graph;
  return (
    <div data-vpn-marker={VPN_UI_MARKER} data-testid="vpn-section">
      <VpnPanel resolveCid={getCurrentCid} workspace={state.workspace?.name || 'Workspace'} managesNetwork={managesNetwork} graph={graph} />
    </div>
  );
}

/**
 * The desktop's VPN switch as a workspace page loads it: its own lazy chunk, reached only through
 * `__VPN__ ? lazy(() => import(this)) : null` (components/desktop/desk-ports-page.tsx). The I/O half;
 * VpnTraySwitch draws. Nothing is drawn while the agent is away or is one without VPN, and its state is
 * read afresh when an agent comes back.
 */
import { useMemo } from 'react';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { usePermission } from '@/hooks/use-permission';
import { confirms } from '@/hooks/use-permission-result';
import { useWorkspaceIsHosted } from '@/hooks/use-workspace-is-hosted';
import type { VpnPolicyApi } from '@/lib/vpn/advertise-port';
import { workspaceVpnPolicyApi } from '@/lib/vpn/advertise-wire';
import { useAgentVpn } from '@/lib/vpn/use-agent-vpn';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { VpnTraySwitch } from './VpnTraySwitch';

export default function VpnDeskTool({ account }: { account: bigint }): JSX.Element | null {
  const { state } = useWorkspace();
  const managesNetwork: boolean = confirms(usePermission(WORKSPACE_ROOT_ID, 'ManageNetwork'));
  const hosted: boolean | null = useWorkspaceIsHosted();
  const policyApi: VpnPolicyApi = useMemo((): VpnPolicyApi => workspaceVpnPolicyApi(account), [account]);
  if (useAgentVpn() === null) return null;
  return <VpnTraySwitch key={account.toString()} account={account} workspace={state.workspace?.name || 'Workspace'} managesNetwork={managesNetwork} policyApi={policyApi} hosted={hosted} />;
}

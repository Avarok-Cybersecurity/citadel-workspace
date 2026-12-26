import { useParams } from 'react-router-dom';
import { SettingsPage } from '@/components/settings/page/SettingsPage';
import { useAdminStanding, type AdminStanding } from '@/components/layout/sidebar/use-admin-standing';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { sectionFromParam } from '@/lib/settings/sections';
import { useAgentVpn } from '@/lib/vpn/use-agent-vpn';
import type { VpnSupport } from 'citadel-internal-service-wasm-client';

/** Settings for a signed-in person, inside the workspace's shell: /settings and /settings/<section>. */
export default function Settings(): JSX.Element {
  const { section } = useParams<{ section: string }>();
  const { state } = useWorkspace();
  const admin: AdminStanding = useAdminStanding();
  const vpn: VpnSupport | null = useAgentVpn();
  return (
    <SettingsPage
      section={sectionFromParam(section)}
      standing={{ signedIn: true, isAdmin: admin.isAdmin, canEditWorkspace: admin.canEditWorkspace, managesNetwork: admin.managesNetwork, offersBilling: admin.billingSlug !== undefined, adminAnswered: admin.adminAnswered, agentHasVpn: vpn !== null }}
      workspaceName={state.workspace?.name || 'Workspace'}
    />
  );
}

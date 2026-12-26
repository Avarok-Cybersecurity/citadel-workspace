/**
 * What the signed-in person may administer, asked once in one place: the workspace menu's admin rows
 * (AdminMenuRows) and the Settings page's workspace sections (pages/Settings) read the same answers.
 */
import { useMemo } from 'react';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { connectionManager } from '@/lib/connection';
import { readControlPlaneBase } from '@/lib/onboarding/control-plane-config';
import { createControlPlane, type ControlPlane } from '@/lib/onboarding/control-plane-client';
import { planAndBillingSlug } from '@/lib/onboarding/billing-portal';
import { readBilling, type Billing } from '@/lib/deployment/page-meta';
import { useWorkspaceAddress } from '@/hooks/use-workspace-address';
import { usePermission } from '@/hooks/use-permission';
import { confirms, hasAnswer, permits } from '@/hooks/use-permission-result';

export interface AdminStanding {
  /** Manages roles or configures the workspace: the admin rows are theirs. */
  isAdmin: boolean;
  canEditWorkspace: boolean;
  /** Holds ManageNetwork at the root, confirmed: Settings → Network (the TURN servers) is theirs. */
  managesNetwork: boolean;
  /** Both administrator questions have a real answer, yes or no: not loading, not unanswered, not a cache miss. */
  adminAnswered: boolean;
  /** The hosted workspace's billing address; undefined where there is no plan to manage. */
  billingSlug: string | undefined;
  api: ControlPlane | undefined;
}

export function useAdminStanding(): AdminStanding {
  const { state } = useWorkspace();
  // The permission the server checks for UpdateWorkspaceProfile, asked of the root and of this
  // workspace, as the appearance editor asks for Themes.
  const workspaceId: string = state.workspace?.id ?? WORKSPACE_ROOT_ID;
  const rootPermission: ReturnType<typeof usePermission> = usePermission(WORKSPACE_ROOT_ID, 'UpdateWorkspace');
  const ownPermission: ReturnType<typeof usePermission> = usePermission(workspaceId, 'UpdateWorkspace');
  const canEditWorkspace: boolean = permits(rootPermission) || permits(ownPermission);
  // The section CLAIMS administration (its header says Admin), so it waits for a known yes:
  // `confirms`, not `permits`, or every Guest would see it while their answer is on its way.
  // Either permission makes someone an administrator here: ManageRoles for people and roles,
  // EditWorkspaceConfig for the workspace's own settings. Each control inside keeps its own gate.
  const rolesAnswer: ReturnType<typeof usePermission> = usePermission(WORKSPACE_ROOT_ID, 'ManageRoles');
  const configAnswer: ReturnType<typeof usePermission> = usePermission(WORKSPACE_ROOT_ID, 'EditWorkspaceConfig');
  const managesRoles: boolean = confirms(rolesAnswer);
  const configuresWorkspace: boolean = confirms(configAnswer);
  const managesNetwork: boolean = confirms(usePermission(WORKSPACE_ROOT_ID, 'ManageNetwork'));
  const controlPlaneBase: string | undefined = readControlPlaneBase(document);
  // Only the hosted Worker fills the control plane's tag, and it always fills this one beside it.
  const billing: Billing | undefined = controlPlaneBase === undefined ? undefined : readBilling(document);
  const api: ControlPlane | undefined = useMemo((): ControlPlane | undefined => controlPlaneBase === undefined
    ? undefined
    : createControlPlane((input: string, init?: RequestInit): Promise<Response> => fetch(input, init), controlPlaneBase),
  [controlPlaneBase]);
  const serverAddress: string | undefined = useWorkspaceAddress(
    configuresWorkspace && controlPlaneBase !== undefined,
    connectionManager.getConnectionInfo()?.serverAddress,
  );
  // Hosted workspaces only: a self-hosted server has no plan, and a page with no
  // control plane has nobody to ask.
  const billingSlug: string | undefined = planAndBillingSlug({
    configuresWorkspace,
    serverAddress,
    controlPlaneBase,
    billing,
  });

  // A permission, not a role name: the same question TopBar's account button and the switcher's shield ask
  // (ManageRoles), plus the workspace's own settings, so nobody is an administrator in two
  // places and not in the third.
  return { isAdmin: managesRoles || configuresWorkspace, adminAnswered: hasAnswer(rolesAnswer) && hasAnswer(configAnswer), canEditWorkspace, managesNetwork, billingSlug, api };
}

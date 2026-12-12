/**
 * The workspace menu's admin rows (as an administrator of a hosted workspace sees them), and "Plan & billing" as they open it. The dialog's session request is
 * refused (as the server refuses a member without EditWorkspaceConfig), so pressing "Manage
 * subscription" shows the claim-code form; no new tab is opened (`openTab` answers as a popup
 * blocker would) and the control plane is never reached: these scenarios measure layout.
 */
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { AdminRows } from '@/components/layout/sidebar/AdminMenuRows';
import { ManageSubscriptionDialog } from '@/components/layout/sidebar/ManageSubscriptionDialog';
import { createControlPlane } from '@/lib/onboarding/control-plane-client';

const NOOP = () => {};
const NEVER = () => new Promise(() => {});
const REFUSED = () => Promise.reject(new Error("Permission denied: EditWorkspaceConfig is required to manage this workspace's plan"));

export const BILLING_SCENARIOS = {
  'admin-settings-menu': () => (
    <DropdownMenu open>
      <DropdownMenuTrigger className="m-4 min-h-[44px] rounded-md border px-3">Workspace</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64" data-testid="admin-settings-menu"><AdminRows canEditWorkspace offersBilling onAsk={NOOP} /></DropdownMenuContent>
    </DropdownMenu>
  ),
  'plan-and-billing': () => (
    <ManageSubscriptionDialog
      open onOpenChange={NOOP} slug="acme-research-and-development-laboratories"
      api={createControlPlane(NEVER, '/api')} openTab={() => null} openSessionPortal={REFUSED}
    />
  ),
};

/**
 * The workspace menu's admin rows (as an administrator of a hosted workspace sees them), and "Plan & billing" as they open it. The dialog's session request is
 * refused (as the server refuses a member without EditWorkspaceConfig), so pressing "Manage
 * subscription" shows the claim-code form; no new tab is opened (`openTab` answers as a popup
 * blocker would) and the control plane is never reached: these scenarios measure layout.
 *
 * "Upgrade plan" for a Free workspace: the picker (whose Checkout request never answers), and the
 * Plan row as Settings draws it for a Free and a paid workspace, the tier answered in-page.
 */
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { AdminRows } from '@/components/layout/sidebar/AdminMenuRows';
import { ManageSubscriptionDialog } from '@/components/layout/sidebar/ManageSubscriptionDialog';
import { createControlPlane } from '@/lib/onboarding/control-plane-client';
import { MemoryRouter } from 'react-router-dom';
import { UpgradePlanDialog } from '@/components/settings/page/UpgradePlanDialog';
import { PlanAndBilling } from '@/components/settings/page/PlanAndBilling';

const NOOP = () => {};
const NEVER = () => new Promise(() => {});
/** A control plane whose registry says the workspace is on `tier`. */
const onTier = (tier) => createControlPlane(async () => new Response(JSON.stringify({ slug: 'acme', status: 'active', tier }), { status: 200 }), '/api');
const planRow = (tier) => () => (
  <MemoryRouter initialEntries={['/settings/billing']}>
    <div className="mx-auto max-w-3xl p-4">
      <PlanAndBilling slug="acme" api={onTier(tier)} openTab={() => null} openSessionPortal={NEVER} openCheckout={NEVER} />
    </div>
  </MemoryRouter>
);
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
  'upgrade-plan': () => <UpgradePlanDialog open onOpenChange={NOOP} openTab={() => null} openCheckout={NEVER} onCheckoutOpened={NOOP} />,
  'plan-row-free': planRow('free'),
  'plan-row-paid': planRow('business'),
};

import { useAdminStanding, type AdminStanding } from '@/components/layout/sidebar/use-admin-standing';
import { openBrowserPortalTab } from '@/lib/onboarding/browser-portal-tab';
import WorkspaceService from '@/lib/workspace-service';
import { PlanAndBilling } from './PlanAndBilling';

/**
 * Settings, Plan and billing, for whoever configures a hosted workspace that takes payments
 * (use-admin-standing.ts): its Plan row (PlanAndBilling), wired to this member's session and a
 * real browser tab.
 */
export function BillingSection(): JSX.Element | null {
  const { billingSlug, api }: AdminStanding = useAdminStanding();
  if (billingSlug === undefined || api === undefined) return null;
  return (
    <PlanAndBilling
      slug={billingSlug}
      api={api}
      openTab={openBrowserPortalTab}
      openSessionPortal={() => WorkspaceService.openBillingPortal()}
      openCheckout={(plan) => WorkspaceService.openUpgradeCheckout(plan)}
    />
  );
}

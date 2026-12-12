import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ManageSubscriptionDialog } from '@/components/layout/sidebar/ManageSubscriptionDialog';
import { useAdminStanding, type AdminStanding } from '@/components/layout/sidebar/use-admin-standing';
import { openBrowserPortalTab } from '@/lib/onboarding/browser-portal-tab';
import WorkspaceService from '@/lib/workspace-service';
import { SETTING_ROW } from '../setting-row';

/**
 * Settings, Plan and billing: the plan is changed in the Stripe billing portal, which opens in a
 * new tab once the server (or the claim code) says this person may. That exchange is the existing
 * one (ManageSubscriptionDialog); this is where it is asked for.
 */
export function BillingSection(): JSX.Element | null {
  const { billingSlug, api }: AdminStanding = useAdminStanding();
  const [asking, setAsking] = useState<boolean>(false);
  if (billingSlug === undefined || api === undefined) return null;
  return (
    <div className={SETTING_ROW} data-testid="settings-billing">
      <div className="min-w-0">
        <p className="text-sm font-medium">Subscription</p>
        <p className="text-xs text-muted-foreground">Change or cancel the plan, update the card and see invoices in the billing portal.</p>
      </div>
      <Button variant="outline" className="min-h-[36px] shrink-0 gap-2 max-md:min-h-[44px]" onClick={(): void => setAsking(true)} data-testid="open-plan-and-billing">
        <ExternalLink className="h-4 w-4" aria-hidden="true" />Manage subscription
      </Button>
      <ManageSubscriptionDialog open={asking} onOpenChange={setAsking} slug={billingSlug} api={api} openTab={openBrowserPortalTab} openSessionPortal={() => WorkspaceService.openBillingPortal()} />
    </div>
  );
}

import { Trace } from '@/components/loading/Trace';
import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ArrowUpCircle, ExternalLink } from 'lucide-react';
import type { BillingPortalAnswer, UpgradeCheckoutAnswer, UpgradePlan } from 'citadel-workspace-client-ts';
import { Button } from '@/components/ui/button';
import { ManageSubscriptionDialog } from '@/components/layout/sidebar/ManageSubscriptionDialog';
import type { PortalTab } from '@/lib/onboarding/billing-portal';
import type { ControlPlane } from '@/lib/onboarding/control-plane-client';
import { billingAction, upgradeReturn } from '@/lib/onboarding/upgrade-plan';
import { tierById } from '@/lib/onboarding/tiers';
import { SETTING_ROW } from '../setting-row';
import { UpgradePlanDialog } from './UpgradePlanDialog';
import { usePlanTier, type PlanTier, type PlanTierState } from './use-plan-tier';

const BUTTON: string = 'min-h-[36px] shrink-0 gap-2 max-md:min-h-[44px]';

/** The sentence under "Plan": which plan the registry says this workspace is on, or that it is changing. */
function planLine(plan: PlanTier): string {
  switch (plan.kind) {
    case 'loading': return 'Reading the plan…';
    case 'unknown': return 'Change or cancel the plan, update the card and see invoices in the billing portal.';
    case 'applying': return 'Waiting for Stripe to confirm the payment…';
    case 'slow': return "The payment hasn't been confirmed yet. It can take a few minutes; this page shows the new plan once it has.";
    case 'known': return billingAction(plan.tier) === 'upgrade'
      ? `${tierById(plan.tier).name} plan. Upgrade for more members, storage and secure links.`
      : `${tierById(plan.tier).name} plan. Change or cancel it, update the card and see invoices in the billing portal.`;
  }
}

export interface PlanAndBillingProps {
  readonly slug: string;
  readonly api: ControlPlane;
  /** Opens an empty tab, or returns null when the browser refused one. */
  readonly openTab: () => PortalTab | null;
  /** `OpenBillingPortal` over this member's session. */
  readonly openSessionPortal: () => Promise<BillingPortalAnswer>;
  /** `OpenUpgradeCheckout` over this member's session. */
  readonly openCheckout: (plan: UpgradePlan) => Promise<UpgradeCheckoutAnswer>;
}

/**
 * The Plan row of Settings, Plan and billing. A Free workspace is upgraded here: a plan picker,
 * then Stripe Checkout (UpgradePlanDialog). A paid one is changed in the Stripe billing portal,
 * opened once the server (or the claim code) says this person may (ManageSubscriptionDialog).
 * Which one shows is the registry's tier; if it cannot be read, the portal, which answers for
 * itself.
 */
export function PlanAndBilling({ slug, api, openTab, openSessionPortal, openCheckout }: PlanAndBillingProps): JSX.Element {
  const returned: 'paid' | 'cancelled' | null = upgradeReturn(useLocation().search);
  const { plan, upgradedTo, watch }: PlanTierState = usePlanTier(slug, api, returned === 'paid');
  const [asking, setAsking] = useState<'manage' | 'upgrade' | null>(null);
  const upgrade: boolean = (plan.kind === 'known' && billingAction(plan.tier) === 'upgrade') || plan.kind === 'slow';
  const busy: boolean = plan.kind === 'loading' || plan.kind === 'applying';

  return (
    <div className={SETTING_ROW} data-testid="settings-billing">
      <div className="min-w-0">
        <p className="text-sm font-medium">Plan</p>
        <p className="text-xs text-muted-foreground" data-testid="settings-billing-plan" aria-live="polite">{planLine(plan)}</p>
        {upgradedTo !== null && (
          <p role="status" className="pt-1 text-xs font-medium text-foreground" data-testid="settings-billing-upgraded">
            This workspace is now on the {tierById(upgradedTo).name} plan.
          </p>
        )}
      </div>
      {busy && <Trace className="h-4 w-4 text-muted-foreground" label={null} />}
      {!busy && upgrade && (
        <Button className={BUTTON} onClick={(): void => setAsking('upgrade')} data-testid="open-upgrade-plan">
          <ArrowUpCircle className="h-4 w-4" aria-hidden="true" />Upgrade plan
        </Button>
      )}
      {!busy && !upgrade && (
        <Button variant="outline" className={BUTTON} onClick={(): void => setAsking('manage')} data-testid="open-plan-and-billing">
          <ExternalLink className="h-4 w-4" aria-hidden="true" />Manage subscription
        </Button>
      )}
      <ManageSubscriptionDialog open={asking === 'manage'} onOpenChange={(o: boolean): void => setAsking(o ? 'manage' : null)} slug={slug} api={api} openTab={openTab} openSessionPortal={openSessionPortal} />
      <UpgradePlanDialog
        open={asking === 'upgrade'}
        onOpenChange={(o: boolean): void => setAsking(o ? 'upgrade' : null)}
        openTab={openTab}
        openCheckout={openCheckout}
        onCheckoutOpened={watch}
      />
    </div>
  );
}

import { Trace } from '@/components/loading/Trace';
import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { UpgradeCheckoutAnswer, UpgradePlan } from 'citadel-workspace-client-ts';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { PlanChooser } from '@/components/create-workspace/PlanChooser';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import type { PortalTab } from '@/lib/onboarding/billing-portal';
import {
  INITIAL_UPGRADE, UPGRADE_REFUSAL_COPY, UPGRADE_TIERS, upgradeOutcome, upgradePlanOf, type UpgradeOutcome, type UpgradeRefusal,
} from '@/lib/onboarding/upgrade-plan';
import { recovery, type Recovery } from '@/lib/recovery-route/recovery';
import type { PlanSelection } from '@/lib/onboarding/tiers';

interface UpgradePlanDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Opens an empty tab, or returns null when the browser refused one. */
  readonly openTab: () => PortalTab | null;
  /** `OpenUpgradeCheckout` over this member's session; rejects when the server refuses this member. */
  readonly openCheckout: (plan: UpgradePlan) => Promise<UpgradeCheckoutAnswer>;
  /** Told once Checkout is open, so the page can watch for the plan the webhook applies. */
  readonly onCheckoutOpened: () => void;
}

type Outcome =
  | { readonly kind: 'choosing' }
  | { readonly kind: 'opening' }
  | { readonly kind: 'opened'; readonly checkoutUrl: string; readonly blocked: boolean }
  | { readonly kind: 'refused'; readonly refusal: UpgradeRefusal; readonly detail: string | null };

const CHOOSING: Outcome = { kind: 'choosing' };
const ANSWER: string = 'min-h-[44px]';
/** Refusals that leave the picker open: the plan can be changed, or asked for again. */
const KEEPS_CHOOSING: ReadonlySet<UpgradeRefusal> = new Set<UpgradeRefusal>(['billing.upgrade.plan-refused', 'billing.upgrade.failed']);

interface RefusalActions {
  readonly dismiss: () => void;
  readonly choose: () => void;
  readonly again: () => Promise<void>;
}

/** Each refusal's way out (lib/recovery-route/surfaces/billing.ts), bound to this dialog. */
function refusalRecovery(refusal: UpgradeRefusal, { dismiss, choose, again }: RefusalActions): Recovery {
  switch (refusal) {
    case 'billing.upgrade.not-allowed': return recovery(refusal, { dismiss });
    case 'billing.upgrade.not-free': return recovery(refusal, { dismiss });
    case 'billing.upgrade.completing': return recovery(refusal, { dismiss });
    case 'billing.upgrade.not-configured': return recovery(refusal, { dismiss });
    case 'billing.upgrade.plan-refused': return recovery(refusal, { focus: choose });
    case 'billing.upgrade.failed': return recovery(refusal, { retry: again });
  }
}

/**
 * "Upgrade plan": the paid plans, from the same cards, steppers and total creation shows
 * (PlanChooser), then Stripe Checkout in a new tab. Nothing here says the plan changed: the page
 * watches the registry for the plan the webhook applies (use-plan-tier.ts).
 */
export function UpgradePlanDialog({ open, onOpenChange, openTab, openCheckout, onCheckoutOpened }: UpgradePlanDialogProps): JSX.Element {
  const [plan, setPlan] = useState<PlanSelection>(INITIAL_UPGRADE);
  const [outcome, setOutcome] = useState<Outcome>(CHOOSING);

  const close = (next: boolean): void => {
    if (!next) {
      setPlan(INITIAL_UPGRADE);
      setOutcome(CHOOSING);
    }
    onOpenChange(next);
  };

  const pay = async (): Promise<void> => {
    if (outcome.kind === 'opening') return;
    // Opened while the click still counts as the user's, so it is not blocked as a popup.
    const tab: PortalTab | null = openTab();
    setOutcome({ kind: 'opening' });
    let answer: UpgradeOutcome;
    try {
      answer = upgradeOutcome(await openCheckout(upgradePlanOf(plan)));
    } catch {
      // The server refused this member (an Error answer), as it refuses anyone without EditWorkspaceConfig.
      tab?.close();
      setOutcome({ kind: 'refused', refusal: 'billing.upgrade.not-allowed', detail: null });
      return;
    }
    if (answer.kind === 'refused') {
      tab?.close();
      setOutcome(answer);
      return;
    }
    if (tab) tab.navigate(answer.checkoutUrl);
    setOutcome({ kind: 'opened', checkoutUrl: answer.checkoutUrl, blocked: tab === null });
    onCheckoutOpened();
  };

  const choosing: boolean = outcome.kind === 'choosing' || outcome.kind === 'opening' || (outcome.kind === 'refused' && KEEPS_CHOOSING.has(outcome.refusal));
  const busy: boolean = outcome.kind === 'opening';

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-3xl" data-testid="upgrade-plan-dialog">
        <DialogHeader>
          <DialogTitle>Upgrade plan</DialogTitle>
          <DialogDescription>
            Choose a paid plan for this workspace. You&apos;ll pay in Stripe Checkout, which opens in a new tab; members, messages and files stay as they are.
          </DialogDescription>
        </DialogHeader>

        {choosing && <PlanChooser plan={plan} onChange={setPlan} offered={UPGRADE_TIERS} billed />}

        {outcome.kind === 'refused' && (
          <RecoveryNotice
            recovery={refusalRecovery(outcome.refusal, { dismiss: () => close(false), choose: () => setOutcome(CHOOSING), again: pay })}
            message={outcome.detail === null ? UPGRADE_REFUSAL_COPY[outcome.refusal] : `${UPGRADE_REFUSAL_COPY[outcome.refusal]} (${outcome.detail})`}
          />
        )}

        {outcome.kind === 'opened' && (
          <p role="status" className="text-sm text-foreground" data-testid="upgrade-checkout-opened">
            {outcome.blocked ? (
              <a href={outcome.checkoutUrl} target="_blank" rel="noopener noreferrer" className={`${ANSWER} inline-flex items-center gap-1 underline`}>
                Open Stripe Checkout <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            ) : 'Stripe Checkout opened in a new tab.'}
            {' '}This page shows the new plan as soon as the payment is confirmed.
          </p>
        )}

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" className={ANSWER} onClick={() => close(false)}>
            {choosing ? 'Cancel' : 'Done'}
          </Button>
          {choosing && (
            <Button type="button" className={`${ANSWER} gap-2`} disabled={busy} onClick={() => { const _: Promise<void> = pay(); }} data-testid="upgrade-continue">
              {busy && <Trace className="h-4 w-4" label={null} />}
              Continue to payment
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

import type { JSX } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { TIERS, isPaid, type PlanSelection, type Tier } from '@/lib/onboarding/tiers';
import type { Billing } from '@/lib/deployment/page-meta';
import { PlanChooser } from './PlanChooser';
import { StepHeading } from './StepHeading';

export { INTERVAL_NAME } from './PlanChooser';

export interface PlanStepProps {
  readonly plan: PlanSelection;
  readonly onChange: (plan: PlanSelection) => void;
  readonly onBack: () => void;
  readonly onContinue: () => void;
  /** The "Have a code?" field, under the total; the page wires it to the control plane. */
  readonly coupon: JSX.Element;
  /**
   * Whether this deployment takes payments (page-meta.ts). Disabled (staging), only the free plan
   * is offered, and nothing that leads to Stripe -- interval, seats, add-ons, codes -- is shown.
   */
  readonly billing: Billing;
}

/** Step 2: which plan, how many seats, how much extra storage and links -- and what that costs (PlanChooser). */
export function PlanStep({ plan, onChange, onBack, onContinue, coupon, billing }: PlanStepProps): JSX.Element {
  const billed: boolean = billing === 'enabled';
  const offered: readonly Tier[] = billed ? TIERS : TIERS.filter((t) => !isPaid(t.id));
  return (
    <div>
      <StepHeading title="Choose a plan">Start free, or pay per seat as your team grows.</StepHeading>

      <PlanChooser plan={plan} onChange={onChange} offered={offered} billed={billed} />
      {billed && coupon}

      <div className="mt-8 flex flex-col-reverse gap-3 sm:flex-row justify-between">
        <Button type="button" variant="ghost" size="lg" onClick={onBack} className="h-11 gap-2">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back
        </Button>
        <Button type="button" size="lg" onClick={onContinue} data-testid="create-plan-continue" className="h-11 gap-2">
          Continue
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}

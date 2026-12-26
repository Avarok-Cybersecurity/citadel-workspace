/**
 * A deployment that takes no payments (staging: `<meta name="citadel-billing" content="disabled">`)
 * offers the free plan alone, and nothing on the plan step leads to Stripe. Production's step,
 * beside it, still offers every plan: the control that the assertions can see a paid one.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PlanStep } from '../PlanStep';
import { INITIAL_PLAN } from '@/lib/onboarding/create-flow';
import type { Billing } from '@/lib/deployment/page-meta';

function renderPlans(billing: Billing): void {
  render(
    <PlanStep
      plan={INITIAL_PLAN}
      billing={billing}
      onChange={vi.fn()}
      onBack={vi.fn()}
      onContinue={vi.fn()}
      coupon={<p data-testid="coupon-field">Have a code?</p>}
    />,
  );
}

describe('the plan step', () => {
  it('with billing disabled, offers the free plan only, with no interval and no code', () => {
    renderPlans('disabled');
    expect(screen.getByTestId('plan-free')).toBeInTheDocument();
    expect(screen.queryByTestId('plan-team')).toBeNull();
    expect(screen.queryByTestId('plan-business')).toBeNull();
    expect(screen.getAllByRole('radio', { name: /Free/ })).toHaveLength(1);
    expect(screen.queryByTestId('interval-month')).toBeNull();
    expect(screen.queryByTestId('coupon-field')).toBeNull();
    expect(screen.getByTestId('plan-total-amount')).toHaveTextContent('Free');
  });

  it('with billing enabled, offers every plan, the interval and the code', () => {
    renderPlans('enabled');
    for (const tier of ['free', 'team', 'business']) expect(screen.getByTestId(`plan-${tier}`)).toBeInTheDocument();
    expect(screen.getByTestId('interval-month')).toBeInTheDocument();
    expect(screen.getByTestId('coupon-field')).toBeInTheDocument();
  });
});

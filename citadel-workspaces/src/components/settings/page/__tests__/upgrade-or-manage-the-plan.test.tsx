/**
 * Settings, Plan and billing: a Free workspace offers "Upgrade plan" (the paid plans, then Stripe
 * Checkout in a new tab); a paid one keeps "Manage subscription". After Checkout the page shows the
 * new plan only once the control plane's registry holds it -- what the webhook applied -- never
 * because a redirect said so.
 *
 * The tier is read through the real control-plane client, answered at the fetch boundary by
 * contract-fake.ts. Two stand-ins, as in manage-subscription-opens-the-portal.test.tsx: the session
 * request (`openCheckout`), whose server is the kernel (its own suite admits only
 * EditWorkspaceConfig); and the new tab, which jsdom cannot open.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import type { UpgradeCheckoutAnswer, UpgradePlan } from 'citadel-workspace-client-ts';
import { CHECKOUT_ORIGIN, createControlPlane } from '@/lib/onboarding/control-plane-client';
import type { PortalTab } from '@/lib/onboarding/billing-portal';
import { contractFake, type ContractFake, type Scripted } from '@/lib/onboarding/__tests__/contract-fake';
import { PlanAndBilling } from '../PlanAndBilling';

const CHECKOUT: string = `${CHECKOUT_ORIGIN}/c/pay/cs_test_fixture`;
const tierReply = (tier: string): Scripted => ({ status: 200, body: { slug: 'acme', status: 'active', tier, workspace_host: 'acme.work.avarok.net' } });

interface World {
  fake: ContractFake;
  tabs: Array<{ sentTo: string | undefined; closed: boolean }>;
  plans: UpgradePlan[];
}

function setUp(tiers: string[], answer: () => Promise<UpgradeCheckoutAnswer>, search: string = ''): World {
  const fake: ContractFake = contractFake();
  for (const t of tiers) fake.statusReplies.push(t === 'unreadable' ? { status: 500, body: { error: 'x' } } : tierReply(t));
  const tabs: World['tabs'] = [];
  const openTab = (): PortalTab => {
    const tab: World['tabs'][number] = { sentTo: undefined, closed: false };
    tabs.push(tab);
    return { navigate(url: string): void { tab.sentTo = url; }, close(): void { tab.closed = true; } };
  };
  const plans: UpgradePlan[] = [];
  render(
    <MemoryRouter initialEntries={[`/settings/billing${search}`]}>
      <PlanAndBilling
        slug="acme"
        api={createControlPlane(fake.fetch, '/api')}
        openTab={openTab}
        openSessionPortal={async () => 'NoSubscription'}
        openCheckout={(plan: UpgradePlan) => { plans.push(plan); return answer(); }}
      />
    </MemoryRouter>,
  );
  return { fake, tabs, plans };
}

const opened = async (): Promise<UpgradeCheckoutAnswer> => ({ Opened: { checkout_url: CHECKOUT } });

afterEach(() => { vi.useRealTimers(); });

describe('which button the plan gets', () => {
  it('Free shows Upgrade plan, not Manage subscription', async () => {
    setUp(['free'], opened);
    expect(await screen.findByTestId('open-upgrade-plan')).toHaveTextContent('Upgrade plan');
    expect(screen.queryByTestId('open-plan-and-billing')).toBeNull();
    expect(screen.getByTestId('settings-billing-plan')).toHaveTextContent('Free plan');
  });

  it('a paid plan shows Manage subscription, not Upgrade plan', async () => {
    setUp(['team'], opened);
    expect(await screen.findByTestId('open-plan-and-billing')).toHaveTextContent('Manage subscription');
    expect(screen.queryByTestId('open-upgrade-plan')).toBeNull();
    expect(screen.getByTestId('settings-billing-plan')).toHaveTextContent('Team plan');
  });

  it('an unreadable plan falls back to the portal, which answers for itself', async () => {
    setUp(['unreadable'], opened);
    expect(await screen.findByTestId('open-plan-and-billing')).toBeInTheDocument();
    expect(screen.queryByTestId('open-upgrade-plan')).toBeNull();
  });
});

describe('upgrading', () => {
  it('offers only the paid plans and opens Checkout for the one chosen, then waits for the webhook', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user: UserEvent = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const w: World = setUp(['free', 'free', 'free', 'business'], opened);
    await user.click(await screen.findByTestId('open-upgrade-plan'));
    const dialog: HTMLElement = await screen.findByTestId('upgrade-plan-dialog');
    expect(within(dialog).queryByTestId('plan-free')).toBeNull();
    await user.click(within(dialog).getByTestId('plan-business'));
    await user.click(within(dialog).getByTestId('upgrade-continue'));
    expect(w.plans).toEqual([{ tier: 'business', interval: 'month', seats: 1, storage_blocks: 0, link_packs: 0, chat_document_packs: 0 }]);
    expect(w.tabs).toEqual([{ sentTo: CHECKOUT, closed: false }]);
    expect(await within(dialog).findByTestId('upgrade-checkout-opened')).toHaveTextContent('opened in a new tab');
    // Still Free in the registry: no claim of a new plan.
    expect(screen.queryByTestId('settings-billing-upgraded')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(screen.queryByTestId('settings-billing-upgraded')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(await screen.findByTestId('settings-billing-upgraded')).toHaveTextContent('now on the Business plan');
  });

  it('a member the server refuses is told so, and the tab closes', async () => {
    const user: UserEvent = userEvent.setup();
    const w: World = setUp(['free'], () => Promise.reject(new Error('Permission denied: EditWorkspaceConfig is required')));
    await user.click(await screen.findByTestId('open-upgrade-plan'));
    await user.click(await screen.findByTestId('upgrade-continue'));
    expect(await screen.findByRole('alert')).toHaveTextContent("Only someone who manages this workspace's settings");
    expect(w.tabs).toEqual([{ sentTo: undefined, closed: true }]);
  });

  it('a workspace that turned paid meanwhile is sent to the portal instead', async () => {
    const user: UserEvent = userEvent.setup();
    const w: World = setUp(['free'], async () => 'NotFree');
    await user.click(await screen.findByTestId('open-upgrade-plan'));
    await user.click(await screen.findByTestId('upgrade-continue'));
    expect(await screen.findByRole('alert')).toHaveTextContent('already on a paid plan');
    expect(w.tabs[0].closed).toBe(true);
  });
});

describe('back from Checkout', () => {
  it('shows the new plan once the registry holds it, and not before', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    setUp(['free', 'team'], opened, '?upgrade=paid');
    expect(await screen.findByTestId('settings-billing-plan')).toHaveTextContent('Waiting for Stripe');
    expect(screen.queryByTestId('settings-billing-upgraded')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(await screen.findByTestId('settings-billing-upgraded')).toHaveTextContent('now on the Team plan');
    expect(screen.getByTestId('open-plan-and-billing')).toBeInTheDocument();
  });

  it('a cancelled Checkout reads the plan once, as any visit does', async () => {
    const w: World = setUp(['free'], opened, '?upgrade=cancelled');
    expect(await screen.findByTestId('open-upgrade-plan')).toBeInTheDocument();
    expect(w.fake.requests.filter((r) => r.path.endsWith('/status'))).toHaveLength(1);
  });
});

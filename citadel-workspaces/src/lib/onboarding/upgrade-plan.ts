/**
 * "Upgrade plan" for a Free hosted workspace: which button Plan and billing shows, what the
 * server's answer to `OpenUpgradeCheckout` means, and how the page learns the plan changed.
 *
 * No I/O here. The request is the workspace service's, the tier read is the control plane's
 * (`tenantTier`), the tab is the caller's (`PortalTab`) and the clock is injected (`wait`), so
 * every decision is testable without a browser, a network or a timer.
 */
import type { UpgradeCheckoutAnswer, UpgradePlan } from 'citadel-workspace-client-ts';
import { isCheckoutUrl } from './control-plane-client';
import { paidPlanFields, type PaidPlanFields } from './tenant-request';
import { TIERS, isPaid, type PlanSelection, type Tier, type TierId } from './tiers';
import type { BILLING_SURFACES } from '@/lib/recovery-route/surfaces/billing';

/** The plans an upgrade offers: every paid tier, from the one price list. */
export const UPGRADE_TIERS: readonly Tier[] = TIERS.filter((t: Tier): boolean => isPaid(t.id));

/** Where the picker starts: the first paid tier, monthly, with no add-ons. A choice the admin changes. */
export const INITIAL_UPGRADE: PlanSelection = {
  tier: UPGRADE_TIERS[0].id,
  interval: 'month',
  seats: 1,
  storageBlocks: 0,
  linkPacks: 0,
  chatDocumentPacks: 0,
};

/** Free shows "Upgrade plan"; a paid plan keeps "Manage subscription". */
export type BillingAction = 'upgrade' | 'manage';

export function billingAction(tier: TierId): BillingAction {
  return isPaid(tier) ? 'manage' : 'upgrade';
}

/** The plan as the server takes it. Throws on the free tier: an upgrade always names a paid one. */
export function upgradePlanOf(selection: PlanSelection): UpgradePlan {
  const fields: PaidPlanFields | undefined = paidPlanFields(selection);
  if (fields === undefined) throw new Error('an upgrade names a paid tier');
  return fields;
}

/** Why no Checkout opened: each a recovery surface (lib/recovery-route/surfaces/billing.ts). */
export type UpgradeRefusal = keyof typeof BILLING_SURFACES;

/** What each refusal says; keyed by the whole union, so a new one fails to compile without its words. */
export const UPGRADE_REFUSAL_COPY: { readonly [K in UpgradeRefusal]: string } = {
  'billing.upgrade.not-allowed': "Only someone who manages this workspace's settings can change its plan.",
  'billing.upgrade.not-free': 'This workspace is already on a paid plan. Manage it from the billing portal.',
  'billing.upgrade.completing': 'A payment for this workspace went through. The new plan is being applied.',
  'billing.upgrade.not-configured': "Upgrading isn't available on this deployment.",
  'billing.upgrade.plan-refused': "That plan can't be bought. Change it and continue again.",
  'billing.upgrade.failed': "The upgrade couldn't be started just now.",
};

export type UpgradeOutcome =
  | { readonly kind: 'opened'; readonly checkoutUrl: string }
  | { readonly kind: 'refused'; readonly refusal: UpgradeRefusal; readonly detail: string | null };

const refused = (refusal: UpgradeRefusal, detail: string | null = null): UpgradeOutcome => ({ kind: 'refused', refusal, detail });

/** What the server's answer means for the picker: a Checkout to open, or why not. */
export function upgradeOutcome(answer: UpgradeCheckoutAnswer): UpgradeOutcome {
  if (answer === 'NotFree') return refused('billing.upgrade.not-free');
  if (answer === 'Completing') return refused('billing.upgrade.completing');
  if (answer === 'NotConfigured') return refused('billing.upgrade.not-configured');
  if ('Opened' in answer) {
    // Only Stripe's Checkout: anything else in the answer is never opened.
    return isCheckoutUrl(answer.Opened.checkout_url) ? { kind: 'opened', checkoutUrl: answer.Opened.checkout_url } : refused('billing.upgrade.failed');
  }
  if ('Refused' in answer) return refused('billing.upgrade.plan-refused', answer.Refused.reason);
  return refused('billing.upgrade.failed');
}

/** The query parameter the Checkout returns with (control/checkout.mjs `openUpgradeCheckout`). */
export const UPGRADE_RETURN_PARAM: string = 'upgrade';

/** `paid` or `cancelled` when the page is the Checkout's return, else null. */
export function upgradeReturn(search: string): 'paid' | 'cancelled' | null {
  const value: string | null = new URLSearchParams(search).get(UPGRADE_RETURN_PARAM);
  return value === 'paid' || value === 'cancelled' ? value : null;
}

/** How often, and how many times, the tier is read while the webhook applies a payment. */
export interface TierPolling {
  readonly intervalMs: number;
  readonly attempts: number;
}

/** Two seconds apart for two minutes: Stripe's webhook normally lands within seconds. */
export const UPGRADE_POLLING: TierPolling = { intervalMs: 2000, attempts: 60 };

/**
 * Reads the tier until it is paid: the paid tier, or null when it is still Free after every
 * attempt (or `signal` aborted). A failed read counts as an attempt and is tried again.
 */
export async function awaitPaidTier(
  readTier: () => Promise<TierId>,
  wait: (ms: number) => Promise<void>,
  polling: TierPolling,
  signal: AbortSignal,
): Promise<TierId | null> {
  for (let attempt: number = 0; attempt < polling.attempts && !signal.aborted; attempt += 1) {
    if (attempt > 0) await wait(polling.intervalMs);
    if (signal.aborted) return null;
    try {
      const tier: TierId = await readTier();
      if (isPaid(tier)) return tier;
    } catch {
      // Unreachable for a moment: the next attempt asks again.
    }
  }
  return null;
}

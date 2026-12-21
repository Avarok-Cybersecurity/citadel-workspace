/**
 * The decisions behind "Upgrade plan": which button a tier gets, what each server answer means,
 * and the polling that reports the plan only once the webhook has applied it. Pure: the tier read
 * and the clock are passed in, so no network and no timer is involved.
 */
import { describe, expect, it } from 'vitest';
import {
  awaitPaidTier, billingAction, INITIAL_UPGRADE, UPGRADE_REFUSAL_COPY, UPGRADE_TIERS, upgradeOutcome, upgradePlanOf, upgradeReturn, type TierPolling,
} from '../upgrade-plan';
import type { TierId } from '../tiers';

const POLL: TierPolling = { intervalMs: 10, attempts: 4 };

/** A tier read answering `tiers` in turn (an Error entry is a failed read); records waits. */
interface Reads { read: () => Promise<TierId>; waits: number[]; asked: () => number }

function reads(tiers: ReadonlyArray<TierId | Error>): Reads {
  let i: number = 0;
  const waits: number[] = [];
  return {
    read: async (): Promise<TierId> => {
      const next: TierId | Error = tiers[Math.min(i, tiers.length - 1)];
      i += 1;
      if (next instanceof Error) throw next;
      return next;
    },
    waits,
    asked: (): number => i,
  };
}

describe('which button', () => {
  it('Free upgrades; a paid plan is managed', () => {
    expect(billingAction('free')).toBe('upgrade');
    expect(billingAction('team')).toBe('manage');
    expect(billingAction('business')).toBe('manage');
  });

  it('the picker offers only paid plans, starting on one of them', () => {
    expect(UPGRADE_TIERS.map((t) => t.id)).toEqual(['team', 'business']);
    expect(UPGRADE_TIERS.map((t) => t.id)).toContain(INITIAL_UPGRADE.tier);
  });
});

describe('the plan sent', () => {
  it('is the control plane fields, clamped to what the tier sells', () => {
    expect(upgradePlanOf({ tier: 'team', interval: 'year', seats: 500, storageBlocks: 2, linkPacks: 1, chatDocumentPacks: 3 }))
      .toEqual({ tier: 'team', interval: 'year', seats: 100, storage_blocks: 2, link_packs: 1, chat_document_packs: 0 });
  });

  it('never names the free tier', () => {
    expect(() => upgradePlanOf({ ...INITIAL_UPGRADE, tier: 'free' })).toThrow('paid tier');
  });
});

describe("the server's answer", () => {
  it('opens only a Stripe Checkout address', () => {
    expect(upgradeOutcome({ Opened: { checkout_url: 'https://checkout.stripe.com/c/pay/cs_1' } }))
      .toEqual({ kind: 'opened', checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_1' });
    expect(upgradeOutcome({ Opened: { checkout_url: 'https://evil.example/pay' } }).kind).toBe('refused');
  });

  it('names the way out of each refusal, keeping the plan the server refused', () => {
    expect(upgradeOutcome('NotFree')).toEqual({ kind: 'refused', refusal: 'billing.upgrade.not-free', detail: null });
    expect(upgradeOutcome('Completing')).toEqual({ kind: 'refused', refusal: 'billing.upgrade.completing', detail: null });
    expect(upgradeOutcome('NotConfigured')).toEqual({ kind: 'refused', refusal: 'billing.upgrade.not-configured', detail: null });
    expect(upgradeOutcome({ Refused: { reason: 'seats is an integer from 1 to 100' } }))
      .toEqual({ kind: 'refused', refusal: 'billing.upgrade.plan-refused', detail: 'seats is an integer from 1 to 100' });
    expect(upgradeOutcome({ Unavailable: { reason: 'x' } })).toEqual({ kind: 'refused', refusal: 'billing.upgrade.failed', detail: null });
  });

  it('has words for every refusal', () => {
    for (const sentence of Object.values(UPGRADE_REFUSAL_COPY)) expect(sentence.length).toBeGreaterThan(10);
  });
});

describe('the return from Checkout', () => {
  it('reads paid or cancelled, and nothing else', () => {
    expect(upgradeReturn('?upgrade=paid')).toBe('paid');
    expect(upgradeReturn('?upgrade=cancelled')).toBe('cancelled');
    expect(upgradeReturn('?upgrade=team')).toBeNull();
    expect(upgradeReturn('')).toBeNull();
  });
});

describe('waiting for the webhook', () => {
  const wait = (log: number[]) => async (ms: number): Promise<void> => { log.push(ms); };

  it('reports the paid tier only once the registry holds it', async () => {
    const r: Reads = reads(['free', 'free', 'team']);
    expect(await awaitPaidTier(r.read, wait(r.waits), POLL, new AbortController().signal)).toBe('team');
    expect(r.asked()).toBe(3);
    expect(r.waits).toEqual([10, 10]);
  });

  it('a redirect alone is never a plan: still Free after every read is null', async () => {
    const r: Reads = reads(['free']);
    expect(await awaitPaidTier(r.read, wait(r.waits), POLL, new AbortController().signal)).toBeNull();
    expect(r.asked()).toBe(4);
  });

  it('a failed read is tried again', async () => {
    const r: Reads = reads([new Error('offline'), 'business']);
    expect(await awaitPaidTier(r.read, wait(r.waits), POLL, new AbortController().signal)).toBe('business');
  });

  it('stops when the page goes away', async () => {
    const controller: AbortController = new AbortController();
    const r: Reads = reads(['free']);
    const stopping = async (ms: number): Promise<void> => { r.waits.push(ms); controller.abort(); };
    expect(await awaitPaidTier(r.read, stopping, POLL, controller.signal)).toBeNull();
    expect(r.asked()).toBe(1);
  });
});

/**
 * The tier a hosted workspace is on, as the control plane's registry holds it, and a way to watch
 * it change after a payment. The registry changes only when Stripe's webhook applies a
 * subscription, so what this reports is the applied plan, never what a redirect implied.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { ControlPlane } from '@/lib/onboarding/control-plane-client';
import { awaitPaidTier, UPGRADE_POLLING } from '@/lib/onboarding/upgrade-plan';
import type { TierId } from '@/lib/onboarding/tiers';

export type PlanTier =
  | { readonly kind: 'loading' }
  /** The registry could not be read: the page falls back to the billing portal, which answers for itself. */
  | { readonly kind: 'unknown' }
  | { readonly kind: 'known'; readonly tier: TierId }
  /** A payment is being applied: the tier is read until it is paid. */
  | { readonly kind: 'applying' }
  /** Still Free after every read: the payment may yet land, and the page says so. */
  | { readonly kind: 'slow' };

export interface PlanTierState {
  readonly plan: PlanTier;
  /** The tier just became paid through this page's own watch (shown as a confirmation once). */
  readonly upgradedTo: TierId | null;
  /** Reads the tier until the webhook has applied a paid plan. */
  readonly watch: () => void;
}

const wait = (ms: number): Promise<void> => new Promise((resolve: () => void) => { setTimeout(resolve, ms); });

export function usePlanTier(slug: string, api: ControlPlane, watchAtStart: boolean): PlanTierState {
  const [plan, setPlan] = useState<PlanTier>({ kind: 'loading' });
  const [upgradedTo, setUpgradedTo] = useState<TierId | null>(null);
  const running: MutableRefObject<AbortController | null> = useRef<AbortController | null>(null);

  const watch: () => void = useCallback((): void => {
    running.current?.abort();
    const controller: AbortController = new AbortController();
    running.current = controller;
    setPlan({ kind: 'applying' });
    const read = (): Promise<TierId> => api.tenantTier(slug, controller.signal);
    const _: Promise<void> = awaitPaidTier(read, wait, UPGRADE_POLLING, controller.signal).then((tier: TierId | null): void => {
      if (controller.signal.aborted) return;
      if (tier === null) { setPlan({ kind: 'slow' }); return; }
      setPlan({ kind: 'known', tier });
      setUpgradedTo(tier);
    });
  }, [api, slug]);

  useEffect((): (() => void) => {
    if (watchAtStart) {
      watch();
      return (): void => running.current?.abort();
    }
    const controller: AbortController = new AbortController();
    running.current = controller;
    const _: Promise<void> = api.tenantTier(slug, controller.signal).then(
      (tier: TierId): void => { if (!controller.signal.aborted) setPlan({ kind: 'known', tier }); },
      (): void => { if (!controller.signal.aborted) setPlan({ kind: 'unknown' }); },
    );
    return (): void => running.current?.abort();
  }, [api, slug, watchAtStart, watch]);

  return { plan, upgradedTo, watch };
}

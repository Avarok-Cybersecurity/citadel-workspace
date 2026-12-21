/**
 * Ways out of "Upgrade plan" (components/settings/page/UpgradePlanDialog.tsx) when no Checkout
 * opened: the server refused this member, the workspace is no longer Free, a payment is already
 * being applied, the deployment sells nothing, the plan was not one the catalogue sells, or the
 * request failed.
 */
import type { DeclaredPlan } from '../route';

export const BILLING_SURFACES = {
  /** Only someone who configures the workspace may change its plan; the server said this member does not. */
  'billing.upgrade.not-allowed': { cause: 'policy', presentation: 'inline', primary: { kind: 'acknowledge', why: 'informational' }, alternatives: [] },
  /** The workspace turned paid meanwhile: its plan is changed in the billing portal now. */
  'billing.upgrade.not-free': { cause: 'user', presentation: 'inline', primary: { kind: 'acknowledge', why: 'final-outcome' }, alternatives: [] },
  /** A Checkout was paid and the webhook has yet to apply it: the Plan row shows it when it lands. */
  'billing.upgrade.completing': { cause: 'environment', presentation: 'inline', primary: { kind: 'acknowledge', why: 'informational' }, alternatives: [] },
  /** This deployment takes no payments. */
  'billing.upgrade.not-configured': { cause: 'environment', presentation: 'inline', primary: { kind: 'acknowledge', why: 'informational' }, alternatives: [] },
  /** The plan chosen is not one the catalogue sells: change it in the picker. */
  'billing.upgrade.plan-refused': { cause: 'user', presentation: 'inline', primary: { kind: 'fix-input' }, alternatives: [] },
  /** The request failed on our side or Stripe's: ask again. */
  'billing.upgrade.failed': { cause: 'ours', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
} as const satisfies Record<string, DeclaredPlan>;

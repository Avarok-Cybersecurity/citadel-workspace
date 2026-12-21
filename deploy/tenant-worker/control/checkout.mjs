/**
 * A paid creation's Stripe Checkout Session: opened for the plan (and its coupon), and expired
 * when a retry replaces the reservation it was opened for. An existing Free tenant's upgrade
 * opens the same subscription Checkout for the plan it chose (control/upgrade-checkout.mjs).
 */
import ROUTE_PATHS from "../../../citadel-workspaces/src/app-route-paths.json" with { type: "json" };
import { stripeCouponId } from "../../../billing/coupons-catalogue.mjs";
import { ADDONS, COUPONS, overageKey, overageSoldWith, tierKey } from "./plans.mjs";
import { sha256Hex } from "./secrets.mjs";
import { priceIds, stripe, StripeError } from "./stripe.mjs";

/** True once `sessionId` can no longer be paid: expired now, or already. */
export async function expireCheckout(io, cfg, sessionId) {
  const path = `/checkout/sessions/${encodeURIComponent(sessionId)}`;
  try {
    await stripe(io, cfg.stripeKey, "POST", `${path}/expire`, {}, `expire-${sessionId}`);
    return true;
  } catch (e) {
    // Stripe refuses to expire a session that is not open; ask it which state that is.
    if (!(e instanceof StripeError) || e.status >= 500) throw e;
    return (await stripe(io, cfg.stripeKey, "GET", path)).status === "expired";
  }
}

/**
 * What a discount or trial coupon adds to the Checkout form. A discount names the Stripe coupon
 * its template derives (content-addressed, so no lookup); a trial needs no card, and a
 * subscription still without one when the trial ends is cancelled (the webhook then downgrades the
 * tenant to Free, data kept). A comp coupon never reaches Checkout.
 */
async function couponTerms(coupon) {
  if (coupon === null) return {};
  const template = COUPONS.templates.get(coupon.template);
  if (coupon.kind === "discount") return { "discounts[0][coupon]": await stripeCouponId(template, sha256Hex) };
  if (coupon.kind === "trial") {
    return {
      "subscription_data[trial_period_days]": String(template.trial_days),
      payment_method_collection: "if_required",
      "subscription_data[trial_settings][end_behavior][missing_payment_method]": "cancel",
    };
  }
  throw new Error(`a ${coupon.kind} coupon has no Checkout`);
}

/**
 * The line items and the tenant's metadata of a subscription Checkout for `plan` ({tier, interval,
 * seats, ...add-on quantities}) on `row`'s tenant. Prices are found by the catalogue's lookup keys.
 */
async function subscriptionForm(io, cfg, row, plan) {
  const tierLookup = tierKey(plan.tier, plan.interval);
  const withOverage = overageSoldWith(plan.tier, plan.interval);
  const bought = ADDONS.filter((a) => plan[a.quantityField] > 0);
  const keys = [tierLookup, ...bought.map((a) => a.priceKey(plan.interval)), ...(withOverage ? [overageKey()] : [])];
  const ids = await priceIds(io, cfg.stripeKey, keys);
  const form = {
    mode: "subscription",
    client_reference_id: row.tenant_id,
    "line_items[0][price]": ids.get(tierLookup),
    "line_items[0][quantity]": String(plan.seats),
    "metadata[tenant]": row.slug,
    "metadata[tenant_id]": row.tenant_id,
    // On the subscription too, so every event about it for its whole life says whose it is.
    "subscription_data[metadata][tenant]": row.slug,
    "subscription_data[metadata][tenant_id]": row.tenant_id,
  };
  let next = 1;
  for (const a of bought) {
    form[`line_items[${next}][price]`] = ids.get(a.priceKey(plan.interval));
    form[`line_items[${next}][quantity]`] = String(plan[a.quantityField]);
    next += 1;
  }
  // Metered: billed by what the meter records, so Stripe refuses a quantity on it.
  if (withOverage) form[`line_items[${next}][price]`] = ids.get(overageKey());
  return form;
}

/** Opens the subscription Checkout for `row`'s plan with `coupon`'s terms (null for none). */
export async function openCheckout(io, cfg, row, now, coupon) {
  const back = (path) => `${cfg.publicOrigin}${path}?tenant=${encodeURIComponent(row.slug)}`;
  const form = {
    ...(await subscriptionForm(io, cfg, row, row)),
    success_url: `${back("/create/done")}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${back("/create")}&canceled=1`,
    expires_at: String(now + cfg.checkoutTtl),
    ...(await couponTerms(coupon)),
  };
  return stripe(io, cfg.stripeKey, "POST", "/checkout/sessions", form, `checkout-${row.tenant_id}`);
}

/** Where an upgrade's Checkout sends its payer back: the workspace's own "Plan and billing" settings. */
const UPGRADE_RETURN = ROUTE_PATHS.settingsSection.replace(":section", "billing");

/**
 * Opens the Checkout that moves `row`'s existing (Free) tenant onto `plan`, expiring at
 * `expiresAt` (seconds), under `idempotencyKey`. The subscription carries the tenant's metadata,
 * so the webhook applies it to this row; a customer the tenant already holds (a plan it once
 * paid for) is reused.
 */
export async function openUpgradeCheckout(io, cfg, row, plan, expiresAt, idempotencyKey) {
  const back = `${cfg.publicOrigin}${UPGRADE_RETURN}`;
  const form = {
    ...(await subscriptionForm(io, cfg, row, plan)),
    ...(row.stripe_customer ? { customer: row.stripe_customer } : {}),
    success_url: `${back}?upgrade=paid`,
    cancel_url: `${back}?upgrade=cancelled`,
    expires_at: String(expiresAt),
  };
  return stripe(io, cfg.stripeKey, "POST", "/checkout/sessions", form, idempotencyKey);
}

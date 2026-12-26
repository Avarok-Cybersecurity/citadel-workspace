/**
 * Moving an existing Free tenant onto a paid plan: the Stripe Checkout its admin pays at.
 *
 * Reached only through the tenant's own object (control/tenant-object-calls.mjs), which the node
 * asks once the kernel has admitted a member holding EditWorkspaceConfig (kernel billing.rs). The
 * tenant is found by the object's OWN tenant id, never by anything the request carried.
 *
 * Nothing here changes the plan. The Checkout's subscription carries the tenant's metadata, and
 * the webhook (control/webhook.mjs) applies the plan when Stripe says the subscription exists.
 *
 * One open upgrade Checkout per tenant, kept on its row (migration 0023):
 *   - the same plan asked again while it is open answers the same session;
 *   - another plan expires it at Stripe first (checkout.mjs `expireCheckout`, as a creation retry
 *     does), so two admins choosing different plans cannot both pay;
 *   - one already paid answers `completing` until the webhook has applied it.
 * Two requests racing to store a new session are settled by D1 (store.mjs `holdUpgrade`): the
 * loser expires its own session and answers from what the winner stored.
 */
import { ADDONS, isPaid, tierIds } from "./plans.mjs";
import { checkPaidPlan } from "./plan-request.mjs";
import { expireCheckout, openUpgradeCheckout } from "./checkout.mjs";
import { sha256Hex } from "./secrets.mjs";
import { stripe } from "./stripe.mjs";

/** Every field a plan names. A coupon is not one yet (v1); the plan is an object so one can join it. */
const PLAN_FIELDS = Object.freeze(["tier", "interval", "seats", ...ADDONS.map((a) => a.quantityField)]);
/** Stripe's latest `expires_at` for a Checkout Session, in seconds from its creation. */
const STRIPE_MAX_EXPIRY = 86400;
/**
 * A new session's expiry is fixed per minute, so a request repeated within the minute sends the
 * same body under the same idempotency key, as Stripe requires of a repeat.
 */
const EXPIRY_STEP = 60;

/** `{plan}` (every field, add-ons 0 when none) or `{detail}` saying what is wrong. Pure. */
export function readUpgradePlan(body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return { detail: "the plan is an object" };
  const extra = Object.keys(body).filter((k) => !PLAN_FIELDS.includes(k));
  if (extra.length) return { detail: `unknown fields: ${extra.join(", ")}` };
  const paidTiers = tierIds().filter(isPaid);
  if (!paidTiers.includes(body.tier)) return { detail: `tier is one of ${paidTiers.join(", ")}` };
  const checked = checkPaidPlan(body);
  if (checked.detail !== undefined) return { detail: checked.detail };
  return { plan: { tier: body.tier, ...checked.fields } };
}

/** The plan as one string, the same for the same plan: what the row's open session was opened for. */
export const planKey = (plan) => PLAN_FIELDS.map((k) => String(plan[k])).join(":");

/** Whether `row` may be upgraded here: active, on a Free tier, with no comp grant and no subscription. */
export const upgradable = (row) => row.status === "active" && !isPaid(row.tier) && row.grant_id === null && row.stripe_status === null;

/** The expiry and idempotency key of a new session for `key`, replacing `previous` (null for none), at `now`. */
export async function newSessionTerms(cfg, tenantId, key, previous, now) {
  // CHECKOUT_TTL_SECONDS (1800 to 86400, http.mjs), less the step at its top so the rounding up stays within Stripe's day.
  const lifetime = Math.min(cfg.checkoutTtl, STRIPE_MAX_EXPIRY - EXPIRY_STEP);
  const step = Math.floor(now / EXPIRY_STEP);
  const expiresAt = (step + 1) * EXPIRY_STEP + lifetime;
  const digest = await sha256Hex(`${key}|${previous ?? "none"}|${step}`);
  return { expiresAt, idempotencyKey: `upgrade-${tenantId}-${digest.slice(0, 32)}` };
}

/**
 * The session path's answer for `tenantId`'s object: `{checkout_url}`, or `{refused, detail?}`
 * with `refused` one of billing-not-configured, malformed-plan (with its detail), not-free,
 * completing. Throws when Stripe does, or when no row holds the tenant.
 */
export async function upgradeCheckout(io, cfg, tenantId, body) {
  if (typeof tenantId !== "string" || tenantId.length === 0) throw new Error("this object has no tenant id");
  if (!cfg.deployment.billing || !cfg.stripeKey) return { refused: "billing-not-configured" };
  const read = readUpgradePlan(body);
  if (read.detail !== undefined) return { refused: "malformed-plan", detail: read.detail };
  return openFor(io, cfg, tenantId, read.plan, true);
}

async function openFor(io, cfg, tenantId, plan, mayRetry) {
  const row = await io.store.byTenantId(tenantId);
  if (!row) throw new Error("no registry row holds this object's tenant");
  if (!upgradable(row)) return { refused: "not-free" };
  const key = planKey(plan);
  const held = row.upgrade_checkout;
  if (held !== null) {
    const session = await stripe(io, cfg.stripeKey, "GET", `/checkout/sessions/${encodeURIComponent(held)}`);
    if (session.status === "complete") return { refused: "completing" };
    if (session.status === "open" && row.upgrade_plan === key && typeof session.url === "string") return { checkout_url: session.url };
    // Another plan (or one Stripe no longer serves): it must never be paid once this one opens.
    if (session.status === "open" && !(await expireCheckout(io, cfg, held))) return { refused: "completing" };
  }
  const terms = await newSessionTerms(cfg, row.tenant_id, key, held, io.now());
  const opened = await openUpgradeCheckout(io, cfg, row, plan, terms.expiresAt, terms.idempotencyKey);
  if (await io.store.holdUpgrade(row.tenant_id, held, opened.id, key)) return { checkout_url: opened.url };
  // Another request stored a session first. The same one (a repeat under the same key) is this answer.
  const now = await io.store.byTenantId(tenantId);
  if (now?.upgrade_checkout === opened.id) return { checkout_url: opened.url };
  await expireCheckout(io, cfg, opened.id);
  if (!mayRetry) throw new Error("the tenant's upgrade Checkout kept changing under this request");
  return openFor(io, cfg, tenantId, plan, false);
}

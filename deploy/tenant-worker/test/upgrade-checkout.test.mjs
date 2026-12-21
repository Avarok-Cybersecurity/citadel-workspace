/**
 * An existing Free tenant's upgrade Checkout, through the real Worker, D1 and tenant objects;
 * Stripe is answered at the fetch boundary by helpers.mjs `outbound()` (never the real API).
 *
 * Reached as the session path of the billing portal is: the tenant object's `upgradeCheckout(plan)`,
 * which the node calls once the kernel has admitted a member holding EditWorkspaceConfig (kernel
 * test `only_who_configures_the_workspace_opens_its_billing_portal`, which also shows a member
 * without it never reaches the host). The plan changes only when the webhook says so.
 */
import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { config } from "../control/http.mjs";
import { ioFor } from "../control/dispatch.mjs";
import { upgradeCheckout } from "../control/upgrade-checkout.mjs";
import { deliver, freeTenant, item, objectStats, outbound, subscriptionEvent, tenantObject, tenantRow } from "./helpers.mjs";

const SESSIONS = "https://api.stripe.com/v1/checkout/sessions";
const TEAM = { tier: "team", interval: "month", seats: 3, storage_blocks: 0, link_packs: 1, chat_document_packs: 0 };
const BUSINESS = { ...TEAM, tier: "business", seats: 5 };

const upgrade = (slug, plan) => runInDurableObject(tenantObject(slug), (instance) => instance.upgradeCheckout(plan));
const opened = (calls) => calls.filter((c) => c.url === SESSIONS && c.method === "POST");
const expired = (calls) => calls.filter((c) => c.url.endsWith("/expire")).map((c) => c.url.split("/").at(-2));
const stripeCalls = (calls) => calls.filter((c) => c.url.startsWith("https://api.stripe.com/"));
const sessionOf = (url) => url.split("/").at(-1);
const now = () => Math.floor(Date.now() / 1000);

describe("opening the Checkout", () => {
  it("opens a subscription Checkout for the plan, naming this tenant, and keeps it on the row", async () => {
    const { slug } = await freeTenant("upg");
    const row = await tenantRow(slug);
    const { calls } = outbound();
    const answer = await upgrade(slug, TEAM);
    expect(answer.checkout_url).toMatch(/^https:\/\/checkout\.stripe\.com\/c\/pay\/cs_test_/);
    const [sent] = opened(calls);
    expect(Object.fromEntries(sent.form)).toMatchObject({
      mode: "subscription",
      client_reference_id: row.tenant_id,
      "line_items[0][price]": "price_team_m",
      "line_items[0][quantity]": "3",
      "line_items[1][price]": "price_links_m",
      "line_items[1][quantity]": "1",
      "line_items[2][price]": "price_relay_overage",
      "metadata[tenant_id]": row.tenant_id,
      "subscription_data[metadata][tenant_id]": row.tenant_id,
      success_url: "https://work.avarok.net/settings/billing?upgrade=paid",
      cancel_url: "https://work.avarok.net/settings/billing?upgrade=cancelled",
    });
    expect(sent.form.has("customer")).toBe(false);
    expect(sent.headers["idempotency-key"]).toMatch(new RegExp(`^upgrade-${row.tenant_id}-[0-9a-f]{32}$`));
    expect(Number(sent.form.get("expires_at"))).toBeGreaterThanOrEqual(now() + 1800);
    expect(await tenantRow(slug)).toMatchObject({ upgrade_checkout: sessionOf(answer.checkout_url), upgrade_plan: "team:month:3:0:1:0", tier: "free" });
  });

  it("the same plan again answers the same open session and opens no other", async () => {
    const { slug } = await freeTenant("upgsame");
    outbound();
    const first = await upgrade(slug, TEAM);
    const { calls } = outbound();
    expect(await upgrade(slug, TEAM)).toEqual(first);
    expect(opened(calls)).toEqual([]);
    expect(expired(calls)).toEqual([]);
  });

  it("another plan expires the open session at Stripe before opening its own", async () => {
    const { slug } = await freeTenant("upgother");
    outbound();
    const first = await upgrade(slug, TEAM);
    const { calls } = outbound();
    const second = await upgrade(slug, BUSINESS);
    expect(expired(calls)).toEqual([sessionOf(first.checkout_url)]);
    expect(opened(calls).map((c) => c.form.get("line_items[0][price]"))).toEqual(["price_business_m"]);
    expect(second.checkout_url).not.toBe(first.checkout_url);
    expect((await tenantRow(slug)).upgrade_checkout).toBe(sessionOf(second.checkout_url));
  });

  it("a session already paid answers that the plan is being applied, and opens nothing", async () => {
    const { slug } = await freeTenant("upgpaid");
    outbound();
    await upgrade(slug, TEAM);
    const { calls } = outbound({ expire: { refuse: "complete" } });
    expect(await upgrade(slug, BUSINESS)).toEqual({ refused: "completing" });
    expect(opened(calls)).toEqual([]);
  });

  it("two requests racing for the same plan get one session; the loser's own is expired", async () => {
    const { slug } = await freeTenant("upgrace");
    const { calls, spy } = outbound();
    // Both requests reach Stripe before either stores its session: neither has seen the other's.
    const answerStripe = spy.getMockImplementation();
    let arrived = 0;
    let release;
    const bothArrived = new Promise((r) => { release = r; });
    spy.mockImplementation(async (input, init = {}) => {
      if (String(typeof input === "string" ? input : input.url) === SESSIONS && init.method === "POST") {
        arrived += 1;
        if (arrived === 2) release();
        await bothArrived;
      }
      return answerStripe(input, init);
    });
    const [a, b] = await Promise.all([upgrade(slug, TEAM), upgrade(slug, TEAM)]);
    expect(a).toEqual(b);
    const kept = (await tenantRow(slug)).upgrade_checkout;
    expect(sessionOf(a.checkout_url)).toBe(kept);
    expect(opened(calls)).toHaveLength(2);
    expect(expired(calls)).toHaveLength(1);
    expect(expired(calls)[0]).not.toBe(kept);
  });

  it("reuses the Stripe customer a tenant that once paid already holds", async () => {
    const { slug } = await freeTenant("upgcus");
    await env.CONTROL_DB.prepare("UPDATE tenants SET stripe_customer = 'cus_returning' WHERE slug = ?").bind(slug).run();
    const { calls } = outbound();
    await upgrade(slug, TEAM);
    expect(opened(calls)[0].form.get("customer")).toBe("cus_returning");
  });
});

describe("refusals, before Stripe is asked", () => {
  const refusedWithoutStripe = async (slug, plan) => {
    const { calls } = outbound();
    const answer = await upgrade(slug, plan);
    expect(stripeCalls(calls)).toEqual([]);
    return answer;
  };

  it("a paid, subscribed or comp tenant is not Free", async () => {
    for (const set of ["tier = 'team', interval = 'month', seats = 2", "stripe_status = 'active'", "grant_id = 'design-partner'"]) {
      const { slug } = await freeTenant("upgnotfree");
      await env.CONTROL_DB.prepare(`UPDATE tenants SET ${set} WHERE slug = ?`).bind(slug).run();
      expect(await refusedWithoutStripe(slug, TEAM)).toEqual({ refused: "not-free" });
    }
  });

  it("a plan that names no paid tier, an unknown field or an unsold amount is refused with why", async () => {
    const { slug } = await freeTenant("upgbad");
    const cases = [
      [{ ...TEAM, tier: "free" }, "tier is one of team, business"],
      [{ ...TEAM, tier: undefined }, "tier is one of team, business"],
      [{ ...TEAM, coupon_code: "X" }, "unknown fields: coupon_code"],
      [{ ...TEAM, interval: "week" }, "interval is one of month, year"],
      [{ ...TEAM, seats: 0 }, "seats is an integer from 1 to 100"],
      [{ ...TEAM, chat_document_packs: 1 }, "chat-documents is not sold on team"],
      [null, "the plan is an object"],
    ];
    for (const [plan, detail] of cases) {
      expect(await refusedWithoutStripe(slug, plan)).toEqual({ refused: "malformed-plan", detail });
    }
    expect((await tenantRow(slug)).upgrade_checkout).toBeNull();
  });

  it("a deployment that takes no payments opens nothing", async () => {
    const { slug } = await freeTenant("upgoff");
    const row = await tenantRow(slug);
    const cfg = { ...config(env), deployment: { ...config(env).deployment, billing: false } };
    const { calls } = outbound();
    expect(await upgradeCheckout(ioFor(env), cfg, row.tenant_id, TEAM)).toEqual({ refused: "billing-not-configured" });
    expect(stripeCalls(calls)).toEqual([]);
  });
});

describe("the webhook upgrades the existing tenant", () => {
  const items = [item("citadel-team-month", 3), item("citadel-secure-links-month", 1)];
  const completed = (row, sessionId) => ({
    id: `evt_${crypto.randomUUID()}`,
    type: "checkout.session.completed",
    created: now(),
    data: { object: { id: sessionId, object: "checkout.session", customer: "cus_up", subscription: "sub_up", payment_status: "paid", metadata: { tenant: row.slug, tenant_id: row.tenant_id } } },
  });

  it("the paid plan lands on the same tenant, its object enforces it, and nothing is re-provisioned", async () => {
    const { slug } = await freeTenant("upgwh");
    outbound();
    const answer = await upgrade(slug, TEAM);
    const before = await tenantRow(slug);
    expect((await deliver(completed(before, sessionOf(answer.checkout_url)))).status).toBe(200);
    // The Checkout's own event changes no plan: only the subscription says what was bought.
    expect((await tenantRow(slug)).tier).toBe("free");
    const created = subscriptionEvent("customer.subscription.created", before, { id: `evt_${crypto.randomUUID()}`, created: now(), items, subId: "sub_up" });
    expect((await deliver(created)).status).toBe(200);
    expect(await tenantRow(slug)).toMatchObject({ tenant_id: before.tenant_id, claim_hash: before.claim_hash, status: "active", tier: "team", seats: 3, link_packs: 1, stripe_status: "active" });
    expect((await objectStats(slug)).entitlements).toMatchObject({ tier: "team", seats: 3, members_max: 3, link_packs: 1 });
    // Now paid: another upgrade is refused, and the portal is the way to change the plan.
    const { calls } = outbound();
    expect(await upgrade(slug, BUSINESS)).toEqual({ refused: "not-free" });
    expect(stripeCalls(calls)).toEqual([]);
  });

  it("a tenant that once paid adopts its new subscription even before the Checkout's event", async () => {
    const { slug } = await freeTenant("upgback");
    await env.CONTROL_DB.prepare("UPDATE tenants SET stripe_subscription = 'sub_old', stripe_customer = 'cus_up' WHERE slug = ?").bind(slug).run();
    const row = await tenantRow(slug);
    const created = subscriptionEvent("customer.subscription.created", row, { id: `evt_${crypto.randomUUID()}`, created: now(), items, subId: "sub_new" });
    expect((await deliver(created)).status).toBe(200);
    expect(await tenantRow(slug)).toMatchObject({ tier: "team", stripe_subscription: "sub_new", stripe_status: "active" });
    // Once it holds a live one, a stranger subscription naming it is still ignored.
    const stranger = subscriptionEvent("customer.subscription.updated", row, { id: `evt_${crypto.randomUUID()}`, created: now(), items: [item("citadel-business-month", 9)], subId: "sub_stranger" });
    expect((await deliver(stranger)).status).toBe(200);
    expect(await tenantRow(slug)).toMatchObject({ tier: "team", seats: 3, stripe_subscription: "sub_new" });
  });

  it("an ended subscription of another id does not touch a Free tenant", async () => {
    const { slug } = await freeTenant("upgended");
    await env.CONTROL_DB.prepare("UPDATE tenants SET stripe_subscription = 'sub_old' WHERE slug = ?").bind(slug).run();
    const row = await tenantRow(slug);
    const deleted = subscriptionEvent("customer.subscription.deleted", row, { id: `evt_${crypto.randomUUID()}`, created: now(), items, subId: "sub_other" });
    expect(await (await deliver(deleted)).json()).toMatchObject({ applied: false, note: "a subscription the tenant no longer holds" });
    expect(await tenantRow(slug)).toMatchObject({ tier: "free", stripe_subscription: "sub_old" });
  });

  it("when the upgraded subscription ends, the tenant is Free again and may upgrade afresh", async () => {
    const { slug } = await freeTenant("upgagain");
    outbound();
    await upgrade(slug, TEAM);
    const row = await tenantRow(slug);
    const t = now();
    expect((await deliver(subscriptionEvent("customer.subscription.created", row, { id: `evt_${crypto.randomUUID()}`, created: t, items, subId: "sub_up" }))).status).toBe(200);
    expect((await deliver(subscriptionEvent("customer.subscription.deleted", row, { id: `evt_${crypto.randomUUID()}`, created: t + 1, items, subId: "sub_up", status: "canceled" }))).status).toBe(200);
    expect(await tenantRow(slug)).toMatchObject({ tier: "free", stripe_status: null, upgrade_checkout: null, upgrade_plan: null });
    const { calls } = outbound();
    expect((await upgrade(slug, TEAM)).checkout_url).toMatch(/^https:\/\/checkout\.stripe\.com\//);
    expect(opened(calls)).toHaveLength(1);
  });
});

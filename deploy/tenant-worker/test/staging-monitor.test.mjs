/**
 * The usage monitor on a deployment that takes no payments: usage is still recorded, but relay
 * beyond a plan's included GB is never reported to Stripe's meter, whatever the row says. The
 * production control beside it reports the same overage.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { ioFor } from "../control/dispatch.mjs";
import { config, turnConfig } from "../control/http.mjs";
import { runMonitor } from "../control/monitor.mjs";
import { createBody, deliver, freshSlug, item, outbound, post, relay, subscriptionEvent, tenantRow } from "./helpers.mjs";
import { stagingEnv } from "./staging-helpers.mjs";

const now = () => Math.floor(Date.now() / 1000);

/** An active Team tenant (60 GB of relay included) with a Stripe period holding now. */
async function teamOver(slug) {
  outbound();
  expect((await post("/api/tenants", createBody(slug, { tier: "team", interval: "month", seats: 3 }))).status).toBe(201);
  const period = { start: now() - 86400, end: now() + 29 * 86400 };
  const event = subscriptionEvent("customer.subscription.created", await tenantRow(slug), {
    id: `evt_${crypto.randomUUID()}`, created: now(), items: [item("citadel-team-month", 3)], period,
  });
  expect((await deliver(event)).status).toBe(200);
  await relay(slug, 62.5e9);
  return tenantRow(slug);
}

/** The monitor over `slug` only (the suite's D1 holds every other test's tenants), under `environment`. */
function monitorUnder(environment, slug) {
  const io = ioFor(env);
  const only = { ...io, store: Object.assign(Object.create(io.store), { active: async () => (await io.store.active()).filter((r) => r.slug === slug) }) };
  return runMonitor(only, config(environment), turnConfig(environment));
}

const meterEvents = (calls, tenantId) =>
  calls.filter((c) => c.url === "https://api.stripe.com/v1/billing/meter_events" && c.form.get("identifier").includes(tenantId));

describe("the monitor on staging", () => {
  it("records usage but reports no overage to Stripe", async () => {
    const row = await teamOver(freshSlug("stm"));
    const { calls } = outbound();
    await monitorUnder(stagingEnv(), row.slug);
    expect(calls.filter((c) => c.url.startsWith("https://api.stripe.com"))).toEqual([]);
    const usage = await env.CONTROL_DB.prepare("SELECT MAX(overage_gb) AS overage_gb FROM tenant_usage WHERE tenant_id = ?").bind(row.tenant_id).first();
    expect(usage).toMatchObject({ overage_gb: 2 });
  });

  it("control: production reports the same overage", async () => {
    const row = await teamOver(freshSlug("ctm"));
    const { calls } = outbound();
    await monitorUnder(env, row.slug);
    expect(meterEvents(calls, row.tenant_id)).toHaveLength(1);
  });
});

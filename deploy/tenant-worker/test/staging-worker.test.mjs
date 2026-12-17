/**
 * The Worker under [env.staging]'s configuration: billing refused by the deployment (not by an
 * unset secret), free and comp workspaces still created, the site kept out of search results, and
 * the page told which deployment it is. Each refusal has its production control beside it.
 */
import { describe, expect, it } from "vitest";
import { dispatch } from "../control/dispatch.mjs";
import { pageMeta } from "../control/ui.mjs";
import { ROBOTS_DISALLOW_ALL } from "../control/deployment.mjs";
import { createBody, freshSlug, outbound, post, productionEnv, tenantRow } from "./helpers.mjs";
import { issueCode, paidBody } from "./coupon-helpers.mjs";
import { expectBillingDisabled, staging, STAGING_ORIGIN, stagingEnv, stagingPost } from "./staging-helpers.mjs";
import buildUiScript from "../build-ui.sh?raw";

const STAGING_TURNSTILE = { turnstile: { success: true, hostname: "staging.avarok.net" } };
const at = (path, init) => dispatch(new Request(`${STAGING_ORIGIN}${path}`, init), stagingEnv());
const meta = (html, name) => new RegExp(`<meta name="${name}" content="([^"]*)"`).exec(html)?.[1];

describe("billing on staging", () => {
  it("refuses a paid creation before anything is asked of Turnstile or Stripe", async () => {
    const slug = freshSlug("stp");
    const { calls } = outbound(STAGING_TURNSTILE);
    await expectBillingDisabled(await stagingPost("/api/tenants", paidBody(slug)));
    expect(calls).toEqual([]);
    expect(await tenantRow(slug)).toBeNull();
  });

  it("refuses a paid creation whose code would still need Checkout (a discount or a trial)", async () => {
    for (const template of ["pct-10-once", "trial-14"]) {
      const slug = freshSlug("stc");
      const code = await issueCode({ template });
      const { calls } = outbound(STAGING_TURNSTILE);
      await expectBillingDisabled(await stagingPost("/api/tenants", paidBody(slug, { coupon_code: code })));
      expect(calls.filter((c) => c.url.startsWith("https://api.stripe.com"))).toEqual([]);
      expect(await tenantRow(slug)).toBeNull();
    }
  });

  it("creates a comp workspace, which needs no payment", async () => {
    const code = await issueCode({ grant_id: "design-partner", available_on: ["business"], intervals: ["month"], max_redemptions: 1 });
    const slug = freshSlug("stg");
    const { calls } = outbound(STAGING_TURNSTILE);
    const r = await stagingPost("/api/tenants", paidBody(slug, { tier: "business", coupon_code: code }));
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ slug, status: "active", workspace_host: `${slug}.staging.avarok.net` });
    expect(calls.filter((c) => c.url.startsWith("https://api.stripe.com"))).toEqual([]);
  });

  it("creates a free workspace under the staging domain", async () => {
    const slug = freshSlug("stf");
    outbound(STAGING_TURNSTILE);
    const r = await stagingPost("/api/tenants", createBody(slug));
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ status: "active", workspace_host: `${slug}.staging.avarok.net` });
  });

  it("refuses the billing portal and Stripe's webhook", async () => {
    await expectBillingDisabled(await stagingPost(`/api/tenants/${freshSlug("stp")}/portal`, { claim_code: "0".repeat(64) }));
    const webhook = new Request(`${STAGING_ORIGIN}/api/stripe/webhook`, { method: "POST", headers: { "stripe-signature": "t=1,v1=00" }, body: "{}" });
    await expectBillingDisabled(await dispatch(webhook, stagingEnv()));
  });

  it("control: production answers the same requests as it always did", async () => {
    outbound();
    const paid = await post("/api/tenants", paidBody(freshSlug("ctl")));
    expect(paid.status).toBe(201);
    expect(await paid.json()).toMatchObject({ status: "pending" });
    const portal = await post(`/api/tenants/${freshSlug("ctl")}/portal`, { claim_code: "0".repeat(64) });
    expect((await portal.json()).error).toBe("not-owner");
    const webhook = new Request("https://work.avarok.net/api/stripe/webhook", { method: "POST", headers: { "stripe-signature": "t=1,v1=00" }, body: "{}" });
    expect((await (await dispatch(webhook, productionEnv())).json()).error).not.toBe("billing-disabled");
  });
});

describe("staging is kept out of search results", () => {
  it("serves a robots.txt that disallows everything", async () => {
    const r = await at("/robots.txt");
    expect(r.status).toBe(200);
    expect(await r.text()).toBe(ROBOTS_DISALLOW_ALL);
    expect(r.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("marks every page and API answer noindex, and turns the page's own robots meta around", async () => {
    const page = await at("/create");
    expect(page.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(page.headers.get("content-security-policy")).toContain("challenges.cloudflare.com");
    expect(meta(await page.text(), "robots")).toBe("noindex, nofollow");
    expect((await at("/api/slug/abcdef")).headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("control: production is indexed as before", async () => {
    const page = await dispatch(new Request("https://work.avarok.net/create"), productionEnv());
    expect(page.headers.get("x-robots-tag")).toBeNull();
    expect(meta(await page.text(), "robots")).toBe("index, follow");
    const robots = await dispatch(new Request("https://work.avarok.net/robots.txt"), productionEnv());
    expect(await robots.text()).not.toBe(ROBOTS_DISALLOW_ALL);
  });

  it("a staging tenant host still answers a plain request with 426 and nothing else", async () => {
    const r = await dispatch(new Request(`https://${freshSlug("sth")}.staging.avarok.net/`), stagingEnv());
    expect(r.status).toBe(426);
  });
});

describe("the page is told which deployment it is, from the deployment's own vars", () => {
  it("staging", async () => {
    const html = await (await at("/")).text();
    expect(meta(html, "citadel-tenant-domain")).toBe("staging.avarok.net");
    expect(meta(html, "citadel-turnstile-site-key")).toBe(staging().vars.TURNSTILE_SITE_KEY);
    expect(meta(html, "citadel-deployment")).toBe("staging");
    expect(meta(html, "citadel-billing")).toBe("disabled");
  });

  it("production", async () => {
    const html = await (await dispatch(new Request("https://work.avarok.net/"), productionEnv())).text();
    expect(meta(html, "citadel-tenant-domain")).toBe("work.avarok.net");
    expect(meta(html, "citadel-deployment")).toBe("production");
    expect(meta(html, "citadel-billing")).toBe("enabled");
  });

  it("follows the vars rather than any literal", async () => {
    const env = stagingEnv({ CONTROL_HOST: "elsewhere.example", TURNSTILE_SITE_KEY: "1x00000000000000000000BB" });
    const html = await (await dispatch(new Request("https://elsewhere.example/"), env)).text();
    expect(meta(html, "citadel-tenant-domain")).toBe("elsewhere.example");
    expect(meta(html, "citadel-turnstile-site-key")).toBe("1x00000000000000000000BB");
  });

  it("build-ui.sh checks the bundle ships every one of those tags empty", () => {
    const listed = /for name in ([^;]+); do/.exec(buildUiScript)[1].trim().split(/\s+/);
    // citadel-pairing-origin is oauth-consent.html's alone, which build-ui.sh checks on its own.
    const filled = Object.keys(pageMeta({ indexable: true })).filter((name) => name !== "citadel-pairing-origin").sort();
    expect([...listed].sort()).toEqual(filled);
  });
});

/**
 * The staging deployment as the tests see it: [env.staging] as wrangler reads it (vitest.config.mjs
 * STAGING_CONFIG), and the bindings the Worker would run with there.
 */
import { env } from "cloudflare:test";
import { expect } from "vitest";
import { dispatch } from "../control/dispatch.mjs";
import { STRIPE_SETTINGS } from "../control/deployment.mjs";

export const STAGING_ORIGIN = "https://staging.avarok.net";

export const staging = () => JSON.parse(env.STAGING_CONFIG);

/** The top level's name, D1, Durable Objects, cron and migrations, to hold staging's against. */
export const productionBindings = () => JSON.parse(env.PRODUCTION_BINDINGS);

/**
 * The suite's bindings with [env.staging]'s vars on top. The suite binds test Stripe values for
 * every other test; staging is deployed with none (deploy-targets.mjs), so they are removed here.
 */
export const stagingEnv = (overrides = {}) => ({
  ...env,
  ...Object.fromEntries(STRIPE_SETTINGS.map((name) => [name, undefined])),
  ...staging().vars,
  ...overrides,
});

/** A same-origin JSON POST to the staging control plane. */
export const stagingPost = (path, body, environment = stagingEnv()) =>
  dispatch(
    new Request(`${STAGING_ORIGIN}${path}`, {
      method: "POST",
      headers: { origin: STAGING_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    environment,
  );

/** The refusal every billing route gives on staging, byte for byte. */
export async function expectBillingDisabled(response) {
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: "billing-disabled", detail: "this deployment takes no payments" });
}

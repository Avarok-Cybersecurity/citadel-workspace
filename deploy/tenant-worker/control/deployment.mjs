/**
 * Which deployment this Worker is (wrangler.toml's DEPLOYMENT), and what that allows. Pure: no I/O.
 *
 *   production  sells plans (Stripe), is indexed, shows no banner, takes only Turnstile at /create
 *   staging     takes no payments, asks not to be indexed, shows the UI's "Staging" banner, and
 *               may accept the staging password's proof at /create instead (staging-proof.mjs)
 *
 * The rule lives here only. The UI learns it from the meta tags control/ui.mjs fills in
 * (citadel-deployment, citadel-billing), so it never repeats which deployment bills.
 */
const DEPLOYMENTS = Object.freeze({
  production: Object.freeze({ name: "production", billing: true, indexable: true, stagingProof: false }),
  staging: Object.freeze({ name: "staging", billing: false, indexable: false, stagingProof: true }),
});

/** The Stripe settings a deployment without billing must not carry: a mix is a misconfiguration. */
export const STRIPE_SETTINGS = Object.freeze(["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "STRIPE_PORTAL_CONFIGURATION"]);

/** `{name, billing, indexable, stagingProof}` for DEPLOYMENT's value; anything else is refused, not defaulted. */
export function deploymentOf(value) {
  const found = Object.hasOwn(DEPLOYMENTS, value ?? "") ? DEPLOYMENTS[value] : null;
  if (found === null) throw new Error(`DEPLOYMENT is one of ${Object.keys(DEPLOYMENTS).join(", ")} (given ${JSON.stringify(value)})`);
  return found;
}

/**
 * Throws when a deployment without billing is handed a Stripe setting. Unset secrets are not what
 * turns billing off (the deployment is); a staging Worker given a Stripe key is refused outright
 * rather than left to decide which of the two to believe.
 */
export function assertBillingSettings(deployment, env) {
  if (deployment.billing) return;
  const present = STRIPE_SETTINGS.filter((name) => env[name] !== undefined && env[name] !== "");
  if (present.length) throw new Error(`${present.join(", ")} must not be set on the ${deployment.name} deployment, which takes no payments`);
}

/**
 * The refusal every billing route gives on a deployment that takes no payments. The shape of
 * http.mjs `refuse`, built here so this module imports nothing (http.mjs imports it).
 */
export const billingDisabled = () =>
  new Response(JSON.stringify({ error: "billing-disabled", detail: "this deployment takes no payments" }), {
    status: 403,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

/** robots.txt on a deployment that must not be indexed. */
export const ROBOTS_DISALLOW_ALL = "User-agent: *\nDisallow: /\n";

export const robotsDisallowAll = () =>
  new Response(ROBOTS_DISALLOW_ALL, { status: 200, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

/** `response` with the header that keeps it out of search results. */
export function noindexed(response) {
  const copy = new Response(response.body, response);
  copy.headers.set("x-robots-tag", "noindex, nofollow");
  return copy;
}

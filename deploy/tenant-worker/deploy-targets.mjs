/**
 * What `deploy.sh --env <name>` does differently per deployment, and what it reads from that
 * deployment's wrangler.toml section. Pure: deploy-plan.mjs is the I/O around it, and
 * test/staging-config.test.mjs and scripts/lib/tenant-deploy-env.test.mjs hold it to its word.
 *
 * Whether a deployment bills is control/deployment.mjs's rule, not repeated here: a deployment
 * that bills needs the Stripe secrets and the catalogue audit, one that does not needs neither.
 */
import { deploymentOf, STRIPE_SETTINGS } from "./control/deployment.mjs";
import { publishedDomain } from "./control/publishing/config.mjs";
import { STAGING_PROOF_SECRETS } from "./control/staging-proof.mjs";

/** The id wrangler.toml carries until `wrangler d1 create` has printed the real one. */
export const PLACEHOLDER_D1_ID = "00000000-0000-0000-0000-000000000000";

/**
 * The wrangler.toml section each deployment is: production is the top level (no `--env`, so its
 * commands are the ones deploy.sh always ran), staging is [env.staging].
 */
const WRANGLER_ENVS = Object.freeze({ production: null, staging: "staging" });

export const DEPLOY_ENVS = Object.freeze(Object.keys(WRANGLER_ENVS));

/**
 * `{name, wranglerEnv, requiredSecrets, forbiddenSecrets, stripeAudit}` for a deployment name;
 * refuses any other. A forbidden secret is one that belongs to another deployment: deploy.sh
 * refuses while it exists on this one's Worker.
 */
export function targetOf(name) {
  if (!Object.hasOwn(WRANGLER_ENVS, name ?? "")) {
    throw new Error(`--env is one of ${DEPLOY_ENVS.join(", ")} (given ${JSON.stringify(name)}); there is no default`);
  }
  const { billing, stagingProof } = deploymentOf(name);
  return {
    name,
    wranglerEnv: WRANGLER_ENVS[name],
    // TURN_KEY_ID / TURN_KEY_API_TOKEN stay optional (control/ice.mjs); CITADEL_ADMIN_MLDSA_PUBLIC_KEY
    // until coupons are issued; the staging proof's secrets are its own choice (staging-proof.mjs).
    requiredSecrets: [
      "TURNSTILE_SECRET",
      ...(billing ? ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"] : []),
      "CITADEL_SUPPORT_MLDSA_PUBLIC_KEY",
      "CONTROL_SERVER_KEY_SEED",
    ],
    forbiddenSecrets: [...(billing ? [] : STRIPE_SETTINGS), ...(stagingProof ? [] : STAGING_PROOF_SECRETS)],
    stripeAudit: billing,
  };
}

const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
const D1_NAME = /^[a-z0-9][a-z0-9-]*$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * What deploy.sh reads from `config` (wrangler's `unstable_readConfig` of the deployment's
 * section): the D1 database, and the hosts the smoke checks ask. Refuses a section that is not
 * the deployment it is being deployed as, or whose values could not be passed to a shell safely.
 */
export function configPlan(name, config) {
  const target = targetOf(name);
  const vars = config?.vars ?? {};
  if (vars.DEPLOYMENT !== name) throw new Error(`the ${name} configuration says DEPLOYMENT=${JSON.stringify(vars.DEPLOYMENT)}`);
  const control = (config.d1_databases ?? []).filter((d) => d.binding === "CONTROL_DB");
  if (control.length !== 1) throw new Error(`the ${name} configuration binds CONTROL_DB ${control.length} times, not once`);
  const [{ database_name: d1Name, database_id: d1Id }] = control;
  if (!D1_NAME.test(d1Name ?? "")) throw new Error(`the ${name} D1 database name ${JSON.stringify(d1Name)} is not a D1 name`);
  if (!UUID.test(d1Id ?? "")) throw new Error(`the ${name} D1 database_id ${JSON.stringify(d1Id)} is not an id`);
  const controlHost = vars.CONTROL_HOST;
  if (!HOST.test(controlHost ?? "")) throw new Error(`the ${name} CONTROL_HOST ${JSON.stringify(controlHost)} is not a host name`);
  if (vars.PUBLIC_ORIGIN !== `https://${controlHost}`) throw new Error(`the ${name} PUBLIC_ORIGIN is not https://${controlHost}`);
  return {
    ...target,
    d1Name,
    d1Id,
    d1Placeholder: d1Id === PLACEHOLDER_D1_ID,
    controlHost,
    // "" while the deployment has no published pages: their Worker is then not deployed.
    publishedDomain: publishedDomain(vars) ?? "",
    // A tenant host: a plain request to one is answered 426 whether or not the tenant exists.
    smokeTenantHost: `smoke-probe.${controlHost}`,
  };
}

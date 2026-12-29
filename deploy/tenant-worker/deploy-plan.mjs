#!/usr/bin/env node
/**
 * deploy.sh's reader of deploy-targets.mjs: one value per call, on stdout, for one deployment.
 *
 *   node deploy-plan.mjs <production|staging> <field>
 *
 * wrangler-env, required-secrets, forbidden-secrets and stripe-audit need nothing but the name, so deploy.sh asks for
 * them before installing anything; d1-name, d1-id, d1-placeholder, control-host,
 * smoke-tenant-host and published-domain are read from wrangler.toml as wrangler itself reads it, so they need the
 * Worker's dependencies installed. Any refusal exits non-zero with the reason on stderr.
 */
import { configPlan, targetOf } from "./deploy-targets.mjs";

const TARGET_FIELDS = {
  "wrangler-env": (t) => t.wranglerEnv ?? "",
  "required-secrets": (t) => t.requiredSecrets.join(" "),
  "forbidden-secrets": (t) => t.forbiddenSecrets.join(" "),
  "stripe-audit": (t) => (t.stripeAudit ? "1" : "0"),
};
const CONFIG_FIELDS = {
  "d1-name": (p) => p.d1Name,
  "d1-id": (p) => p.d1Id,
  "d1-placeholder": (p) => (p.d1Placeholder ? "1" : "0"),
  "control-host": (p) => p.controlHost,
  "smoke-tenant-host": (p) => p.smokeTenantHost,
  "published-domain": (p) => p.publishedDomain,
};

async function main([name, field]) {
  const target = targetOf(name);
  if (Object.hasOwn(TARGET_FIELDS, field ?? "")) return TARGET_FIELDS[field](target);
  if (!Object.hasOwn(CONFIG_FIELDS, field ?? "")) {
    throw new Error(`no such field ${JSON.stringify(field)}; known: ${[...Object.keys(TARGET_FIELDS), ...Object.keys(CONFIG_FIELDS)].join(", ")}`);
  }
  const { unstable_readConfig } = await import("wrangler");
  const config = unstable_readConfig({ config: new URL("./wrangler.toml", import.meta.url).pathname, env: target.wranglerEnv ?? "" });
  return CONFIG_FIELDS[field](configPlan(name, config));
}

main(process.argv.slice(2)).then(
  (value) => console.log(value),
  (e) => {
    console.error(`deploy-plan: ${e?.message ?? e}`);
    process.exit(1);
  },
);

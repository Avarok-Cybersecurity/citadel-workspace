/**
 * What the staging configuration promises: its own Worker, hosts and D1, no Stripe anywhere,
 * DEPLOYMENT=staging, and every production var repeated (wrangler does not inherit vars into an
 * env, so a var added to production alone would leave staging's Worker refusing to start). And
 * deploy.sh's plan for each deployment, which test/production-config.test.mjs pins for production.
 */
import { describe, expect, it } from "vitest";
import { config } from "../control/http.mjs";
import { STRIPE_SETTINGS } from "../control/deployment.mjs";
import { STAGING_PROOF_FLAG, STAGING_PROOF_SECRETS } from "../control/staging-proof.mjs";
import { configPlan, PLACEHOLDER_D1_ID, targetOf } from "../deploy-targets.mjs";
import { production, productionEnv } from "./helpers.mjs";
import { productionBindings, staging, stagingEnv } from "./staging-helpers.mjs";
import deployScript from "../deploy.sh?raw";

/** Production vars staging must not have, because it takes no payments. Nothing else. */
const PRODUCTION_ONLY = ["STRIPE_PORTAL_CONFIGURATION"];
/** Staging's own: the staging password's proof at /create (control/staging-proof.mjs). Nothing else. */
const STAGING_ONLY = [STAGING_PROOF_FLAG];

const prodSection = () => ({ ...production(), ...productionBindings() });

describe("[env.staging], as wrangler reads it", () => {
  it("is its own Worker, so its own Durable Object namespace, on staging.avarok.net and its subdomains", () => {
    const s = staging();
    expect(s.name).toBe("citadel-tenant-staging");
    expect(productionBindings().name).toBe("citadel-tenant");
    expect(s.routes).toEqual([
      { pattern: "staging.avarok.net/*", zone_name: "avarok.net" },
      { pattern: "*.staging.avarok.net/*", zone_name: "avarok.net" },
    ]);
  });

  it("has its own D1, and production's Durable Object, migrations, cron and assets", () => {
    const s = staging();
    expect(s.d1_databases).toEqual([
      { binding: "CONTROL_DB", database_name: "citadel-control-staging", database_id: s.d1_databases[0].database_id, migrations_dir: "control/migrations" },
    ]);
    expect(s.d1_databases[0].database_id).not.toBe(productionBindings().d1_databases[0].database_id);
    expect(s.durable_objects).toEqual(productionBindings().durable_objects);
    expect(s.migrations).toEqual(productionBindings().migrations);
    expect(s.triggers).toEqual(productionBindings().triggers);
    expect(s.assets).toEqual(production().assets);
  });

  it("names itself staging, serves staging's hosts, and carries no Stripe setting", () => {
    const { vars } = staging();
    expect(vars).toMatchObject({
      DEPLOYMENT: "staging",
      CONTROL_HOST: "staging.avarok.net",
      PUBLIC_ORIGIN: "https://staging.avarok.net",
      ALLOWED_ORIGINS: "https://staging.avarok.net",
      TURNSTILE_HOSTNAMES: "staging.avarok.net",
      TENANT_DIAGNOSTICS: "off",
      TENANT_PATH_ROUTING: "off",
      WT_ROUTES: "off",
      LOOPBACK_AGENT_ORIGIN: production().vars.LOOPBACK_AGENT_ORIGIN,
      STUN_SERVERS: production().vars.STUN_SERVERS,
    });
    expect(Object.keys(vars).filter((k) => k.startsWith("STRIPE_"))).toEqual([]);
    // No production host leaks in: staging falls back to nothing of production's.
    expect(Object.entries(vars).filter(([, v]) => String(v).includes("work.avarok.net"))).toEqual([]);
  });

  it("has every production var but the Stripe ones, and none production lacks but the staging proof's flag", () => {
    const want = [...Object.keys(production().vars).filter((k) => !PRODUCTION_ONLY.includes(k)), ...STAGING_ONLY].sort();
    expect(Object.keys(staging().vars).sort()).toEqual(want);
    expect(PRODUCTION_ONLY.every((k) => STRIPE_SETTINGS.includes(k))).toBe(true);
  });

  it("production names itself production, and only staging turns the staging proof on", () => {
    expect(production().vars.DEPLOYMENT).toBe("production");
    expect(production().vars[STAGING_PROOF_FLAG]).toBeUndefined();
    expect(staging().vars[STAGING_PROOF_FLAG]).toBe("on");
  });
});

describe("the configuration the Worker reads", () => {
  it("staging takes no payments and is not indexed; production does and is", () => {
    expect(config(stagingEnv()).deployment).toEqual({ name: "staging", billing: false, indexable: false, stagingProof: true });
    expect(config(stagingEnv()).controlHost).toBe("staging.avarok.net");
    expect(config(productionEnv()).deployment).toEqual({ name: "production", billing: true, indexable: true, stagingProof: false });
  });

  it("refuses a missing or unknown DEPLOYMENT rather than assuming one", () => {
    expect(() => config(productionEnv({ DEPLOYMENT: undefined }))).toThrow(/DEPLOYMENT/);
    expect(() => config(productionEnv({ DEPLOYMENT: "" }))).toThrow(/DEPLOYMENT/);
    expect(() => config(productionEnv({ DEPLOYMENT: "prod" }))).toThrow(/DEPLOYMENT is one of production, staging/);
    expect(() => config(productionEnv({ DEPLOYMENT: "toString" }))).toThrow(/DEPLOYMENT/);
  });

  it("refuses a Stripe setting on staging instead of choosing between it and the deployment", () => {
    for (const name of STRIPE_SETTINGS) {
      expect(() => config(stagingEnv({ [name]: "set-by-mistake" }))).toThrow(new RegExp(`${name} must not be set on the staging deployment`));
    }
  });
});

describe("deploy.sh's plan", () => {
  it("production requires the Stripe secrets and audits the catalogue; staging needs neither", () => {
    expect(targetOf("production")).toEqual({
      name: "production",
      wranglerEnv: null,
      requiredSecrets: ["TURNSTILE_SECRET", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "CITADEL_SUPPORT_MLDSA_PUBLIC_KEY", "CONTROL_SERVER_KEY_SEED"],
      forbiddenSecrets: [...STAGING_PROOF_SECRETS],
      stripeAudit: true,
    });
    expect(targetOf("staging")).toEqual({
      name: "staging",
      wranglerEnv: "staging",
      requiredSecrets: ["TURNSTILE_SECRET", "CITADEL_SUPPORT_MLDSA_PUBLIC_KEY", "CONTROL_SERVER_KEY_SEED"],
      forbiddenSecrets: [...STRIPE_SETTINGS],
      stripeAudit: false,
    });
  });

  it("reads each deployment's D1 and hosts from its own section", () => {
    expect(configPlan("production", prodSection())).toMatchObject({
      d1Name: "citadel-control",
      d1Placeholder: false,
      controlHost: "work.avarok.net",
      smokeTenantHost: "smoke-probe.work.avarok.net",
    });
    const s = staging();
    expect(configPlan("staging", s)).toMatchObject({
      d1Name: "citadel-control-staging",
      d1Placeholder: s.d1_databases[0].database_id === PLACEHOLDER_D1_ID,
      controlHost: "staging.avarok.net",
      smokeTenantHost: "smoke-probe.staging.avarok.net",
    });
  });

  it("refuses another deployment's section, an unknown name, or no name", () => {
    expect(() => configPlan("staging", prodSection())).toThrow(/DEPLOYMENT/);
    expect(() => configPlan("production", staging())).toThrow(/DEPLOYMENT/);
    expect(() => targetOf(undefined)).toThrow(/no default/);
    expect(() => targetOf("prod")).toThrow(/no default/);
    expect(() => targetOf("hasOwnProperty")).toThrow(/no default/);
  });

  it("takes what differs per deployment from the plan, never from a literal", () => {
    const code = deployScript.split("\n").filter((line) => !line.trimStart().startsWith("#")).join("\n");
    expect(code).not.toMatch(/work\.avarok\.net|citadel-control(?![-\w])|STRIPE_SECRET_KEY/);
    expect(code).toContain('read -r -a REQUIRED_SECRETS <<< "$(plan required-secrets)"');
    expect(code).toContain('read -r -a FORBIDDEN_SECRETS <<< "$(plan forbidden-secrets)"');
    expect(code).toContain('export CLOUDFLARE_ENV="$WRANGLER_ENV"');
    expect(code).toMatch(/if \[ "\$STRIPE_AUDIT" = 1 \]; then\n\s+say "Stripe: the catalogue matches/);
  });
});

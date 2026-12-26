/**
 * The proof's own wrangler configuration, whole and by itself: staging's, with this environment's
 * names. It has no environments and no routes, so no forgotten flag can make a command mean
 * production or staging. Pure; create.mjs writes it.
 */
import { ACCOUNT_ID, CLASSES, D1, MIGRATION, WORKER } from "./names.mjs";

/** Cloudflare's published test keys whose answer is always no: only the proof password creates a workspace. */
export const TURNSTILE_ALWAYS_FAILS = Object.freeze({ siteKey: "2x00000000000000000000AB", secret: "2x0000000000000000000000000000000AA" });

/** `staging` is wrangler.toml's [env.staging] as wrangler reads it; `issuedAt` is Unix seconds. */
export function proofConfig(staging, { host, d1Id, issuedAt }) {
  if (staging.vars?.DEPLOYMENT !== "staging") throw new Error("not staging's configuration");
  return {
    name: WORKER,
    account_id: ACCOUNT_ID,
    main: "worker.mjs",
    compatibility_date: staging.compatibility_date,
    workers_dev: false,
    preview_urls: false,
    assets: { directory: "./ui-dist", binding: "ASSETS", not_found_handling: staging.assets.not_found_handling, run_worker_first: staging.assets.run_worker_first },
    durable_objects: { bindings: staging.durable_objects.bindings.map(({ name, class_name }) => ({ name, class_name })) },
    migrations: [{ tag: MIGRATION, new_sqlite_classes: [...CLASSES] }],
    d1_databases: [{ binding: "CONTROL_DB", database_name: D1, database_id: d1Id, migrations_dir: "control/migrations" }],
    vars: {
      ...staging.vars,
      CONTROL_HOST: host,
      PUBLIC_ORIGIN: `https://${host}`,
      ALLOWED_ORIGINS: `https://${host}`,
      TURNSTILE_HOSTNAMES: host,
      TURNSTILE_SITE_KEY: TURNSTILE_ALWAYS_FAILS.siteKey,
      PQ_SECURITY_KEY_RP_ID: host,
      CONTROL_SERVER_KEY_ISSUED_AT: String(issuedAt),
      // One host, so its workspaces are paths: wss://<host>/<slug> (control/dispatch.mjs).
      TENANT_PATH_ROUTING: "on",
    },
  };
}

const HEX64 = /^[0-9a-f]{64}$/;

/** The Worker's secrets. The proof's salt and verifier are the operator's; the seed is this run's alone. */
export function proofSecrets({ salt, verifier, seed }) {
  for (const [name, value] of Object.entries({ salt, verifier, seed })) {
    if (!HEX64.test(value ?? "")) throw new Error(`the ${name} is 64 lowercase hex characters`);
  }
  return { TURNSTILE_SECRET: TURNSTILE_ALWAYS_FAILS.secret, CONTROL_SERVER_KEY_SEED: seed, STAGING_PROOF_SALT: salt, STAGING_PROOF_VERIFIER: verifier };
}

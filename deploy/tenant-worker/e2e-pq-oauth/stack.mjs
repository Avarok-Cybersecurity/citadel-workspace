/**
 * The workspace side of the pq-oauth E2E, all in-process: `wrangler dev` running the tenant worker
 * with the real server wasm (proof-lib.mjs), a tenant created through the control plane, claimed
 * by an owner over the agent's WebSocket path (proof-client), and an outside app registered by
 * that owner through the protocol. Production-like: host routing, the tenant reached as its own
 * host (`--local-upstream <slug>.work.avarok.net`), so every URL the library and the pop-up build is
 * the one a deployment serves.
 */
import { readFileSync } from "node:fs";
import { HTTP_BASE, PORT, PRODUCTION_LIKE_OVERRIDES, startWranglerIn, stopWrangler } from "../proof-lib.mjs";
import { CUSTOMER_TERMS_VERSION } from "../control/customer-terms.mjs";
import { start_client } from "../proof-client/pkg/citadel_tenant_proof_client.js";

export const SLUG = "acme";
export const HOST = `${SLUG}.work.avarok.net`;
export const APP_ORIGIN = "https://notes.example";
export const OWNER = { username: "owner-e2e", password: "Correct-Horse-Battery-9" };
const TYPES = new URL("../../../citadel-workspace-types/", import.meta.url);
/** What the app may ever be granted: the shipped default app's cap (one SSOT, not a copy). */
const DEFAULT_APP = JSON.parse(readFileSync(new URL("src/external_apps_default.json", TYPES), "utf8")).draft;
export const MAX_GRANTS = DEFAULT_APP.max_grants;
/** Every grant, read from the generated binding. */
const ALL_GRANTS = [...readFileSync(new URL("bindings/ExternalGrant.ts", TYPES), "utf8").split("=")[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
/** A grant the app may never get: the over-cap case. */
export const OVER_CAP = ALL_GRANTS.find((grant) => !MAX_GRANTS.includes(grant));
if (OVER_CAP === undefined) throw new Error("the default app's cap holds every grant: no over-cap case to test");

export function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

async function createTenant() {
  const res = await fetch(`${HTTP_BASE}/api/tenants`, {
    method: "POST",
    headers: { origin: "https://work.avarok.net", "content-type": "application/json" },
    body: JSON.stringify({ slug: SLUG, display_name: "E2E Acme", tier: "free", turnstile_token: "XXXX.DUMMY.TOKEN.XXXX", accepted_customer_terms_version: CUSTOMER_TERMS_VERSION }),
  });
  const body = await res.json();
  if (res.status !== 201 || !/^[0-9a-f]{64}$/.test(body.claim_code ?? "")) throw new Error(`creating ${SLUG}: ${res.status} ${JSON.stringify(body)}`);
  return body.claim_code;
}

async function ask(client, request) {
  return JSON.parse(await client.request(JSON.stringify(request)));
}

/** The owner registers, signs in, claims the workspace with its claim code, and registers the app. */
async function claimAndRegister(claimCode) {
  const client = await start_client(`wss://127.0.0.1:${PORT}/`, HOST, "warn");
  await client.register(OWNER.username, OWNER.password, null);
  await client.connect(OWNER.username, OWNER.password, null);
  const claimed = await ask(client, {
    UpdateWorkspace: { workspace_id: null, name: null, description: null, workspace_master_password: claimCode, metadata: [...Buffer.from('{"initialized":true}')] },
  });
  if (!("Workspace" in claimed || "Success" in claimed)) throw new Error(`claiming: ${JSON.stringify(claimed)}`);
  // The shipped default app's registration, moved to this app's origin.
  const draft = structuredClone(DEFAULT_APP);
  draft.homepage = APP_ORIGIN;
  draft.allowed_origins = [APP_ORIGIN];
  draft.redirect_uris = [];
  const registered = await ask(client, { ExternalApps: { Register: { draft } } });
  const app = registered?.ExternalApps?.Registered?.app;
  if (!app?.client_id) throw new Error(`registering the app: ${JSON.stringify(registered)}`);
  await client.shutdown();
  return app.client_id;
}

/** Starts the stack in `persistTo` (fresh); resolves `{clientId, stop}`. */
export async function startStack(persistTo, uiDir) {
  // The worker tree wrangler runs: this checkout's deploy/tenant-worker, or a copy carrying a candidate fix.
  const WORKER_DIR = required("E2E_WORKER_DIR");
  readFileSync(`${uiDir}/oauth-consent.html`);
  let wrangler = await startWranglerIn(WORKER_DIR, persistTo, [...PRODUCTION_LIKE_OVERRIDES, "--assets", uiDir]);
  let claimCode;
  try {
    claimCode = await createTenant();
  } finally {
    await stopWrangler(wrangler);
  }
  wrangler = await startWranglerIn(WORKER_DIR, persistTo, [...PRODUCTION_LIKE_OVERRIDES, "--assets", uiDir, "--local-upstream", HOST]);
  try {
    const clientId = await claimAndRegister(claimCode);
    return { clientId, stop: () => stopWrangler(wrangler), log: wrangler.output };
  } catch (e) {
    console.error(wrangler.output().slice(-4000));
    await stopWrangler(wrangler);
    throw e;
  }
}

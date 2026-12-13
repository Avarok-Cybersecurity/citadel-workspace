/**
 * The workspace side of the pq-oauth E2E, all in-process: one `wrangler dev` running the tenant
 * worker with the real server wasm and the built UI, answering both faces of production at once:
 * the UI host (https://work.avarok.net: the app, the shared pairing drop box, the control API) and
 * the tenant host (https://acme.work.avarok.net: the workspace's socket, pq-oauth, the pop-up).
 *
 * wrangler dev rewrites every request's Host to the first route's (or to --local-upstream), so one
 * instance could only ever be one host. It runs from a copy of wrangler.toml with the routes
 * removed (written to .generated/ at start, never committed), which keeps each request's Host;
 * everything else is production's configuration plus PRODUCTION_LIKE_OVERRIDES (Turnstile only).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PORT, PRODUCTION_LIKE_OVERRIDES, startWranglerIn, stopWrangler } from "../proof-lib.mjs";
import { CUSTOMER_TERMS_VERSION } from "../control/customer-terms.mjs";
import { pinHosts } from "./local-hosts.mjs";

export const SLUG = "acme";
export const UI_HOST = "work.avarok.net";
export const HOST = `${SLUG}.${UI_HOST}`;
export const APP_ORIGIN = "https://notes.example";
export const OTHER_APP_ORIGIN = "https://other.example";
export const OWNER = { username: "owner-e2e", password: "Correct-Horse-Battery-9" };
pinHosts([UI_HOST, HOST]);
const { start_client } = await import("../proof-client/pkg/citadel_tenant_proof_client.js");

const TYPES = new URL("../../../citadel-workspace-types/", import.meta.url);
const DEFAULT_APP = JSON.parse(readFileSync(new URL("src/external_apps_default.json", TYPES), "utf8")).draft;
/** What the app may ever be granted: the shipped default app's cap (one SSOT, not a copy). */
export const MAX_GRANTS = DEFAULT_APP.max_grants;
const ALL_GRANTS = [...readFileSync(new URL("bindings/ExternalGrant.ts", TYPES), "utf8").split("=")[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
/** A grant the app may never get: the over-cap case. */
export const OVER_CAP = ALL_GRANTS.find((grant) => !MAX_GRANTS.includes(grant));
if (OVER_CAP === undefined) throw new Error("the default app's cap holds every grant: no over-cap case to test");

export function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

/** wrangler.toml without its routes, its relative paths pointing back at the worker. */
function routelessConfig() {
  const worker = fileURLToPath(new URL("..", import.meta.url));
  const dir = fileURLToPath(new URL("./.generated/", import.meta.url));
  const toml = readFileSync(`${worker}/wrangler.toml`, "utf8");
  const routeless = toml.replace(/^routes = \[[\s\S]*?^\]\n/m, "");
  if (routeless === toml) throw new Error("wrangler.toml has no routes block to remove: the harness is out of date");
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}/wrangler.toml`, routeless
    .replace('main = "worker.mjs"', 'main = "../../worker.mjs"')
    .replace('directory = "./ui-dist"', 'directory = "../../ui-dist"')
    .replace('migrations_dir = "control/migrations"', 'migrations_dir = "../../control/migrations"'));
  return dir;
}

export const at = (host, path) => `https://${host}:${PORT}${path}`;

async function createTenant() {
  const res = await fetch(at(UI_HOST, "/api/tenants"), {
    method: "POST",
    headers: { origin: `https://${UI_HOST}`, "content-type": "application/json" },
    body: JSON.stringify({ slug: SLUG, display_name: "E2E Acme", tier: "free", turnstile_token: "XXXX.DUMMY.TOKEN.XXXX", accepted_customer_terms_version: CUSTOMER_TERMS_VERSION }),
  });
  const body = await res.json();
  if (res.status !== 201 || !/^[0-9a-f]{64}$/.test(body.claim_code ?? "")) throw new Error(`creating ${SLUG}: ${res.status} ${JSON.stringify(body)}`);
  return body.claim_code;
}

const ask = async (client, request) => JSON.parse(await client.request(JSON.stringify(request)));

async function registerApp(client, origin) {
  // The shipped default app's registration, moved to `origin`.
  const draft = structuredClone(DEFAULT_APP);
  draft.homepage = origin;
  draft.allowed_origins = [origin];
  draft.redirect_uris = [];
  const registered = await ask(client, { ExternalApps: { Register: { draft } } });
  const app = registered?.ExternalApps?.Registered?.app;
  if (!app?.client_id) throw new Error(`registering ${origin}: ${JSON.stringify(registered)}`);
  return app.client_id;
}

/** The owner registers, signs in, claims the workspace with its claim code, and registers two apps. */
async function claimAndRegister(claimCode) {
  const client = await start_client(`wss://${HOST}:${PORT}/`, HOST, "warn");
  await client.register(OWNER.username, OWNER.password, null);
  await client.connect(OWNER.username, OWNER.password, null);
  const claimed = await ask(client, {
    UpdateWorkspace: { workspace_id: null, name: null, description: null, workspace_master_password: claimCode, metadata: [...Buffer.from('{"initialized":true}')] },
  });
  if (!("Workspace" in claimed || "Success" in claimed)) throw new Error(`claiming: ${JSON.stringify(claimed)}`);
  const clientId = await registerApp(client, APP_ORIGIN);
  const otherClientId = await registerApp(client, OTHER_APP_ORIGIN);
  await client.shutdown();
  return { clientId, otherClientId };
}

/** Starts the stack in `persistTo` (fresh) serving `uiDir`; resolves `{clientId, otherClientId, stop, log}`. */
export async function startStack(persistTo, uiDir) {
  for (const entry of ["index.html", "oauth-consent.html"]) readFileSync(`${uiDir}/${entry}`);
  const wrangler = await startWranglerIn(routelessConfig(), persistTo, [...PRODUCTION_LIKE_OVERRIDES, "--assets", uiDir]);
  try {
    const apps = await claimAndRegister(await createTenant());
    return { ...apps, stop: () => stopWrangler(wrangler), log: wrangler.output };
  } catch (e) {
    console.error(wrangler.output().slice(-4000));
    await stopWrangler(wrangler);
    throw e;
  }
}

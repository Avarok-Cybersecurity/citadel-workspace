/**
 * What the deployed configuration promises: a tenant host answers its WebSocket and nothing else
 * (no stats: connections, row counts, entitlements, a claim-code fingerprint), tenants are reached
 * by subdomain only, and every host the routes send here reaches the Worker before any asset.
 */
import { describe, expect, it } from "vitest";
import { dispatch } from "../control/dispatch.mjs";
import { config } from "../control/http.mjs";
import { argonCost, newInstance } from "../control/tenant-node.mjs";
import { createBody, freshSlug, outbound, post, production, productionEnv, tenantObject } from "./helpers.mjs";
import { targetOf } from "../deploy-targets.mjs";
import deployScript from "../deploy.sh?raw";

const STATS_FIELDS = ["accepted", "connections", "stored", "entitlements", "master_password_sha256_prefix", "provisioned", "wasm_instance"];

async function activeTenant() {
  const slug = freshSlug("pc");
  outbound();
  const r = await post("/api/tenants", createBody(slug));
  expect(r.status).toBe(201);
  return slug;
}

async function expectNothingSaid(response) {
  expect(response.status).toBe(426);
  expect(response.headers.get("upgrade")).toBe("websocket");
  const text = await response.text();
  for (const field of STATS_FIELDS) expect(text).not.toContain(field);
  expect(text).toBe("a workspace is reached over a WebSocket");
}

describe("wrangler.toml, as wrangler reads it", () => {
  it("turns diagnostics and path routing off", () => {
    const { vars } = production();
    expect(vars.TENANT_DIAGNOSTICS).toBe("off");
    expect(vars.TENANT_PATH_ROUTING).toBe("off");
    expect(config(productionEnv())).toMatchObject({ diagnostics: false, pathRouting: false, controlHost: "work.avarok.net" });
  });
  it("gives members a WebTransport route since the rollout, and none when it is turned off", () => {
    expect(production().vars.WT_ROUTES).toBe("on");
    expect(config(productionEnv()).wtRoutes).toBe(true);
    expect(config(productionEnv({ WT_ROUTES: "off" })).wtRoutes).toBe(false);
  });
  it("routes the apex and every tenant host to the Worker, which runs before any asset", () => {
    const { routes, assets } = production();
    expect(routes).toEqual([
      { pattern: "work.avarok.net/*", zone_name: "avarok.net" },
      { pattern: "*.work.avarok.net/*", zone_name: "avarok.net" },
    ]);
    expect(assets).toMatchObject({ binding: "ASSETS", run_worker_first: true, not_found_handling: "single-page-application" });
  });
  it("hashes a legacy registration's password at no less than the SDK's floor", () => {
    const wasm = newInstance();
    expect(argonCost(wasm, productionEnv()).meetsFloor()).toBe(true);
    // The control: the cost production ran with, at which the node warned "suitable for tests only".
    expect(argonCost(wasm, productionEnv({ ARGON_MEM_KIB: "4096", ARGON_TIME_COST: "1" })).meetsFloor()).toBe(false);
  });
  it("refuses a diagnostics switch that is neither on nor off", () => {
    expect(() => config(productionEnv({ TENANT_DIAGNOSTICS: "yes" }))).toThrow(/TENANT_DIAGNOSTICS/);
    expect(() => config(productionEnv({ TENANT_DIAGNOSTICS: undefined }))).toThrow(/TENANT_DIAGNOSTICS/);
  });
});

describe("a tenant host under the production configuration", () => {
  it("answers a plain request to an active tenant with 426 and no stats", async () => {
    const slug = await activeTenant();
    const prod = productionEnv();
    await expectNothingSaid(await dispatch(new Request(`https://${slug}.work.avarok.net/`), prod));
    await expectNothingSaid(await dispatch(new Request(`https://${slug}.work.avarok.net/stats`), prod));
    await expectNothingSaid(await dispatch(new Request(`https://${slug}.work.avarok.net/`, { method: "POST", body: "x" }), prod));
  });
  it("says the same for a slug that does not exist, so a probe learns nothing", async () => {
    await expectNothingSaid(await dispatch(new Request(`https://${freshSlug("nx")}.work.avarok.net/`), productionEnv()));
  });
  it("does not reach a tenant by path: /<slug> on the apex is the site", async () => {
    const slug = await activeTenant();
    const r = await dispatch(new Request(`https://work.avarok.net/${slug}`), productionEnv());
    // The site's shell, as a 404: no app route is /<slug> (control/ui.mjs isAppRoute).
    expect(r.status).toBe(404);
    expect(r.headers.get("content-type")).toMatch(/^text\/html/);
    const text = await r.text();
    for (const field of STATS_FIELDS) expect(text).not.toContain(field);
  });
  // The control: the same request with diagnostics on is answered with the stats, so the
  // assertions above would see them if production exposed them.
  it("control: with TENANT_DIAGNOSTICS on, the same request is the object's stats", async () => {
    const slug = await activeTenant();
    const r = await dispatch(new Request(`https://${slug}.work.avarok.net/`), productionEnv({ TENANT_DIAGNOSTICS: "on" }));
    expect(r.status).toBe(200);
    const stats = await r.json();
    expect(stats).toMatchObject({ provisioned: true, accepted: 0 });
    expect(stats.master_password_sha256_prefix).toMatch(/^[0-9a-f]{8}$/);
  });
  it("the object itself serves no stats, whatever the Worker's switch", async () => {
    const slug = await activeTenant();
    const object = tenantObject(slug);
    await expectNothingSaid(await object.fetch(new Request(`https://${slug}.work.avarok.net/`)));
  });
});

describe("Avarok support's public key", () => {
  it("has no value in wrangler.toml: it is only ever the CITADEL_SUPPORT_MLDSA_PUBLIC_KEY secret", () => {
    expect(production().vars).not.toHaveProperty("CITADEL_SUPPORT_MLDSA_PUBLIC_KEY");
    expect(config(productionEnv({ CITADEL_SUPPORT_MLDSA_PUBLIC_KEY: undefined })).supportPublicKey).toBeNull();
  });
  it("is a secret deploy.sh refuses to deploy production without", () => {
    expect(targetOf("production").requiredSecrets).toContain("CITADEL_SUPPORT_MLDSA_PUBLIC_KEY");
    // deploy.sh's list is that plan's, for the deployment it was given.
    expect(deployScript).toContain('read -r -a REQUIRED_SECRETS <<< "$(plan required-secrets)"');
  });
  it("is refused when it is not an ML-DSA-65 key, rather than served with", () => {
    expect(() => config(productionEnv({ CITADEL_SUPPORT_MLDSA_PUBLIC_KEY: "ab".repeat(100) }))).toThrow(/CITADEL_SUPPORT_MLDSA_PUBLIC_KEY/);
  });
});

// Without both, the server builds with no synchronized.work in its catalogue (kernel build.rs
// lists an app-ABI app only with its stored module), and every new workspace lacks it.
describe("deploy.sh and the signed synchronized.work app", () => {
  const lines = deployScript.split("\n");
  const lineWith = (needle) => lines.find((line) => line.includes(needle)) ?? "";
  const at = (needle) => deployScript.indexOf(needle);
  const SIG = '"$CITADEL_FIRST_PARTY_SIGNED_DIR/synchronized-work/app.mldsa.sig"';
  const MODULE = '"$CITADEL_FIRST_PARTY_SIGNED_DIR/synchronized-work/module.wasm"';

  it("refuses a deploy whose signed apps hold no synchronized-work signature, naming the app", () => {
    expect(lineWith(SIG)).toMatch(/^\s*\[ -f "\$CITADEL_FIRST_PARTY_SIGNED_DIR\/synchronized-work\/app\.mldsa\.sig" \] \|\| fail "[^"]*synchronized-work[^"]*"$/);
  });
  it("refuses one whose synchronized-work module is missing or empty, naming the app", () => {
    expect(lineWith(MODULE)).toMatch(/^\s*\[ -s "\$CITADEL_FIRST_PARTY_SIGNED_DIR\/synchronized-work\/module\.wasm" \] \|\| fail "[^"]*synchronized-work[^"]*"$/);
  });
  it("checks both before any build or network step", () => {
    const checks = [at(SIG), at(MODULE)];
    const steps = ["\nnpm ci --no-audit --no-fund\n", "\n./build.sh\n", "\n./build-ui.sh\n", "\nnpx --no-install vitest run\n", "\nwr deploy", "curl "];
    for (const check of checks) expect(check).toBeGreaterThan(0);
    for (const step of steps) {
      expect(at(step), step).toBeGreaterThan(0);
      for (const check of checks) expect(check, `${step.trim()} runs before a synchronized-work check`).toBeLessThan(at(step));
    }
  });
});

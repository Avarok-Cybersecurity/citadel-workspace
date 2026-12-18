/**
 * The staging password's proof at /create (control/staging-proof.mjs, control/human-check.mjs):
 * staging with the right proof creates a workspace without asking Turnstile; a wrong proof is
 * refused; a request without one is judged by Turnstile as before; and production ignores even a
 * valid proof, by each of its guards on its own.
 *
 * The vector is made up for these tests (password "correct horse battery", salt 0xab * 32); it is
 * not staging's, which exists only as staging secrets.
 */
import { describe, expect, it } from "vitest";
import { dispatch } from "../control/dispatch.mjs";
import { deploymentOf } from "../control/deployment.mjs";
import { constantTimeEqual, stagingProofConfig, stagingProofPasses } from "../control/staging-proof.mjs";
import { createBody, freshSlug, outbound, productionEnv, tenantRow } from "./helpers.mjs";
import { STAGING_ORIGIN, stagingEnv, stagingPost } from "./staging-helpers.mjs";

const SALT = "ab".repeat(32);
const TOKEN = "03cbee0a9452bab9ee7889692596dfc55bc29dcfe4b793643e543ab961d269b1";
const VERIFIER = "c0c32f34f188458e1da9d1e8f545265bb3d541579279bb6b963f0b97830b40da";
const WRONG = `${TOKEN.slice(0, 63)}${TOKEN.endsWith("0") ? "1" : "0"}`;
const SECRETS = { STAGING_PROOF_SALT: SALT, STAGING_PROOF_VERIFIER: VERIFIER };
const STAGING = deploymentOf("staging");
const PRODUCTION = deploymentOf("production");

const proofBody = (slug, proof) => {
  const { turnstile_token: _, ...rest } = createBody(slug);
  return { ...rest, staging_proof: proof };
};
const siteverifyCalls = (calls) => calls.filter((c) => c.url.startsWith("https://challenges.cloudflare.com"));
const PASSING = { turnstile: { success: true, hostname: "staging.avarok.net" } };
const FAILING = { turnstile: { success: false, "error-codes": ["invalid-input-response"] } };

describe("the staging password's proof at /create", () => {
  it("staging with the right proof creates the workspace, and Turnstile is never asked", async () => {
    const slug = freshSlug("spk");
    const { calls } = outbound(FAILING);
    const r = await stagingPost("/api/tenants", proofBody(slug, TOKEN), stagingEnv(SECRETS));
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ slug, status: "active", workspace_host: `${slug}.staging.avarok.net` });
    expect(siteverifyCalls(calls)).toEqual([]);
  });

  it("a wrong proof is refused, and creates nothing", async () => {
    const slug = freshSlug("spw");
    const { calls } = outbound(PASSING);
    const r = await stagingPost("/api/tenants", proofBody(slug, WRONG), stagingEnv(SECRETS));
    expect(r.status).toBe(403);
    expect((await r.json()).error).toBe("turnstile");
    expect(await tenantRow(slug)).toBeNull();
    expect(siteverifyCalls(calls)).toEqual([]);
  });

  it("a proof of the wrong shape is a malformed request", async () => {
    const r = await stagingPost("/api/tenants", proofBody(freshSlug("spm"), TOKEN.toUpperCase()), stagingEnv(SECRETS));
    expect(r.status).toBe(400);
  });

  it("without a proof, staging is judged by Turnstile as before", async () => {
    const passing = outbound(PASSING);
    const ok = await stagingPost("/api/tenants", createBody(freshSlug("spt")), stagingEnv(SECRETS));
    expect(ok.status).toBe(201);
    expect(siteverifyCalls(passing.calls)).toHaveLength(1);
    const failing = outbound(FAILING);
    const slug = freshSlug("spf");
    const refused = await stagingPost("/api/tenants", createBody(slug), stagingEnv(SECRETS));
    expect(refused.status).toBe(403);
    expect(siteverifyCalls(failing.calls)).toHaveLength(1);
    expect(await tenantRow(slug)).toBeNull();
  });

  it("staging with the proof unconfigured ignores it: no flag, or a missing secret", async () => {
    for (const env of [stagingEnv({ ...SECRETS, STAGING_PROOF: undefined }), stagingEnv({ STAGING_PROOF_SALT: SALT }), stagingEnv()]) {
      outbound(PASSING);
      const slug = freshSlug("spu");
      const r = await stagingPost("/api/tenants", proofBody(slug, TOKEN), env);
      expect(r.status).toBe(403);
      expect(await tenantRow(slug)).toBeNull();
    }
  });

  it("production ignores a valid proof, even with the flag and both secrets set by mistake", async () => {
    const env = productionEnv({ ...SECRETS, STAGING_PROOF: "on" });
    const post = (body) =>
      dispatch(new Request("https://work.avarok.net/api/tenants", {
        method: "POST", headers: { origin: "https://work.avarok.net", "content-type": "application/json" }, body: JSON.stringify(body),
      }), env);
    const alone = outbound(PASSING);
    const slug = freshSlug("spp");
    const r = await post(proofBody(slug, TOKEN));
    expect(r.status).toBe(403);
    expect(await r.json()).toMatchObject({ error: "turnstile", detail: "turnstile_token is required" });
    expect(siteverifyCalls(alone.calls)).toEqual([]);
    // With a Turnstile token beside it, Turnstile alone decides: a failing one is refused.
    const beside = outbound(FAILING);
    const r2 = await post({ ...createBody(slug), staging_proof: TOKEN });
    expect(r2.status).toBe(403);
    expect(siteverifyCalls(beside.calls)).toHaveLength(1);
    expect(await tenantRow(slug)).toBeNull();
  });
});

describe("each guard on its own", () => {
  it("the configuration: production never yields a proof, whatever its env says", () => {
    expect(stagingProofConfig(PRODUCTION, { ...SECRETS, STAGING_PROOF: "on" })).toBeNull();
    expect(stagingProofConfig(STAGING, { ...SECRETS, STAGING_PROOF: "on" })).not.toBeNull();
  });

  it("the request: a proof is never accepted for production, even handed a configured one", () => {
    const configured = stagingProofConfig(STAGING, { ...SECRETS, STAGING_PROOF: "on" });
    expect(stagingProofPasses(STAGING, configured, TOKEN)).toBe(true);
    expect(stagingProofPasses(PRODUCTION, configured, TOKEN)).toBe(false);
    expect(stagingProofPasses(STAGING, configured, WRONG)).toBe(false);
    expect(stagingProofPasses(STAGING, null, TOKEN)).toBe(false);
  });

  it("a configuration that is present but malformed fails the Worker instead of turning the gate off", () => {
    expect(() => stagingProofConfig(STAGING, { ...SECRETS, STAGING_PROOF: "yes" })).toThrow(/STAGING_PROOF/);
    expect(() => stagingProofConfig(STAGING, { STAGING_PROOF: "on", STAGING_PROOF_SALT: "zz", STAGING_PROOF_VERIFIER: VERIFIER })).toThrow(/64 hex/);
  });

  it("compares in constant time over equal lengths, and refuses unequal ones", () => {
    expect(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
    expect(constantTimeEqual(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(false);
    expect(constantTimeEqual(new Uint8Array([1]), new Uint8Array([1, 2]))).toBe(false);
  });
});

describe("the page learns the salt only where the proof is on", () => {
  const salt = async (url, env) => {
    const html = await (await dispatch(new Request(url), env)).text();
    return /<meta name="citadel-staging-proof-salt" content="([^"]*)"/.exec(html)?.[1];
  };
  it("staging, configured: the salt; staging, unconfigured: empty", async () => {
    expect(await salt(`${STAGING_ORIGIN}/create`, stagingEnv(SECRETS))).toBe(SALT);
    expect(await salt(`${STAGING_ORIGIN}/create`, stagingEnv())).toBe("");
  });
  it("production, even with the secrets set by mistake: empty", async () => {
    expect(await salt("https://work.avarok.net/create", productionEnv({ ...SECRETS, STAGING_PROOF: "on" }))).toBe("");
  });
});

/**
 * The staging password's proof: on the staging deployment only, /create accepts a proof that the
 * person knows the staging test password in place of a Turnstile token, so post-deploy browser
 * tests can create workspaces there. Owner decision, 2026-12-17.
 *
 * The password never leaves the person's machine. The page computes
 *   token    = SHA3-256(password bytes || salt bytes)
 * and sends the token's hex; this Worker holds only
 *   verifier = SHA3-256(token)
 * and the salt, both Worker secrets on staging, and compares SHA3-256(token) with the verifier in
 * constant time. A captured token is worth the password on staging and nothing anywhere else.
 * Not bound to a server nonce: that would need the Worker to hold the token itself, which is the
 * password's equivalent, to gain replay protection TLS already gives a staging-only gate.
 *
 * Off unless every one of these holds, each refusing on its own:
 *   - the deployment's rule allows it (deployment.mjs: staging, never production);
 *   - the STAGING_PROOF var is "on", which only wrangler.toml's [env.staging] sets;
 *   - both secrets are set. Missing configuration means the bypass is off, never a default.
 * This module is the only reader of the two secrets and of the flag.
 */
import { sha3_256 } from "@noble/hashes/sha3.js";

/** The secrets the proof needs; deploy.sh refuses to deploy a deployment that may not use them while they exist. */
export const STAGING_PROOF_SECRETS = Object.freeze(["STAGING_PROOF_SALT", "STAGING_PROOF_VERIFIER"]);
export const STAGING_PROOF_FLAG = "STAGING_PROOF";

const HEX64 = /^[0-9a-f]{64}$/;

const fromHex = (hex) => Uint8Array.from(hex.match(/../g), (pair) => parseInt(pair, 16));

/** Byte-for-byte equality whose time does not depend on where two equal-length inputs differ. */
export function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/**
 * `{salt, verifier}` (salt as hex for the page, verifier as bytes) when `deployment` may take the
 * proof and `env` configures it; otherwise null. Throws on a configuration that is present but
 * malformed, so a typo fails the Worker instead of silently turning the gate off.
 */
export function stagingProofConfig(deployment, env) {
  const flag = env[STAGING_PROOF_FLAG];
  const present = STAGING_PROOF_SECRETS.filter((name) => env[name] !== undefined && env[name] !== "");
  if (!deployment.stagingProof) {
    if (flag !== undefined || present.length) {
      console.error(`[staging-proof] ${[...(flag !== undefined ? [STAGING_PROOF_FLAG] : []), ...present].join(", ")} set on the ${deployment.name} deployment: ignored`);
    }
    return null;
  }
  if (flag === undefined || flag === "off") return null;
  if (flag !== "on") throw new Error(`${STAGING_PROOF_FLAG} is "on", "off" or unset (given ${JSON.stringify(flag)})`);
  if (present.length !== STAGING_PROOF_SECRETS.length) return null;
  const salt = env.STAGING_PROOF_SALT.trim().toLowerCase();
  const verifier = env.STAGING_PROOF_VERIFIER.trim().toLowerCase();
  if (!HEX64.test(salt) || !HEX64.test(verifier)) throw new Error("STAGING_PROOF_SALT and STAGING_PROOF_VERIFIER are 64 hex characters each");
  return Object.freeze({ salt, verifier: fromHex(verifier) });
}

/** Whether `token` (the request's hex) proves the staging password. Re-checks the deployment's rule. */
export function stagingProofPasses(deployment, proof, token) {
  if (!deployment.stagingProof || proof === null) return false;
  if (typeof token !== "string" || !HEX64.test(token)) return false;
  return constantTimeEqual(sha3_256(fromHex(token)), proof.verifier);
}

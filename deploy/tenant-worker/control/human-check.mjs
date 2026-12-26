/**
 * /create's human check: a Turnstile token, or -- on a deployment that may take it and has it
 * configured -- the staging password's proof (staging-proof.mjs). Anywhere else a proof is
 * ignored and the request is judged by Turnstile alone, exactly as if the proof were absent.
 */
import { CREATE_ACTION, verifyTurnstile } from "./turnstile.mjs";
import { stagingProofPasses } from "./staging-proof.mjs";

/** The request's two optional answers: `{human: {turnstile, stagingProof}}` or `{detail}` when it gives neither, or one of the wrong shape. */
export function readHumanProof(body) {
  const turnstile = body.turnstile_token;
  const stagingProof = body.staging_proof;
  if (turnstile !== undefined && (typeof turnstile !== "string" || turnstile.length < 1 || turnstile.length > 2048)) {
    return { detail: "turnstile_token is 1 to 2048 characters" };
  }
  if (stagingProof !== undefined && (typeof stagingProof !== "string" || !/^[0-9a-f]{64}$/.test(stagingProof))) {
    return { detail: "staging_proof is 64 lowercase hex characters" };
  }
  if (turnstile === undefined && stagingProof === undefined) return { detail: "turnstile_token is required" };
  return { human: { turnstile: turnstile ?? null, stagingProof: stagingProof ?? null } };
}

/** Null when the request passes, else the refusal's detail. */
export async function humanCheck(io, cfg, human, ip) {
  if (human.stagingProof !== null && cfg.stagingProof !== null) {
    return stagingProofPasses(cfg.deployment, cfg.stagingProof, human.stagingProof)
      ? null
      : "the staging password's proof is not the one this deployment expects";
  }
  if (human.turnstile === null) return "turnstile_token is required";
  return verifyTurnstile(io, cfg.turnstile, human.turnstile, CREATE_ACTION, ip);
}

/**
 * The pipeline, over the port (port.mjs) and nothing else: build once, then deploy what a pointer
 * names. Every provider call is the adapter's; every rule is the contract's (rules.mjs, smoke.mjs,
 * artifact.mjs), so a second adapter runs this file unchanged.
 */
import { assertArtifact, recordOf } from "./artifact.mjs";
import { DEPLOYMENT_STATES, assertPort } from "./port.mjs";
import { smokeObligations } from "./smoke.mjs";

/** Builds the commit's artifact and stores it (build-once): resolves to its record. */
export async function buildArtifact(adapter, { sha }) {
  const port = assertPort(adapter);
  const { dir } = await port.build({ sha });
  const record = recordOf({ sha, entries: await port.hashFiles({ dir }) });
  await port.uploadArtifact({ sha, dir, record });
  return record;
}

/** The stored artifact for `sha`, re-verified; `expected` is the pointer's digest or null. */
export async function verifiedArtifact(adapter, { sha, expected }) {
  const port = assertPort(adapter);
  const fetched = await port.fetchArtifact({ sha });
  if (fetched === null) throw new Error(`pipeline: no stored artifact for ${sha}; build it first (deploys never build)`);
  const digest = assertArtifact({ record: fetched.record, entries: await port.hashFiles({ dir: fetched.dir }), sha, expected });
  return { dir: fetched.dir, digest };
}

/**
 * Deploys `pointer` to `env` (rules.mjs environmentOf) from the stored artifact: verify, preflight,
 * migrate (expand first), deploy, smoke; the deployment log says in_progress, then success or
 * failure. Throws on any failure, after recording it.
 */
export async function deployPointer(adapter, { env, pointer }) {
  const port = assertPort(adapter);
  if (pointer.environment !== env.name) throw new Error(`pipeline: a ${pointer.environment} pointer cannot deploy ${env.name}`);
  const { dir } = await verifiedArtifact(port, { sha: pointer.sha, expected: pointer.digest });
  const obligations = smokeObligations(env, await port.describe(), { versionJson: await port.artifactVersion({ dir }) });
  const record = (state, detail) => {
    if (!DEPLOYMENT_STATES.includes(state)) throw new Error(`pipeline: ${state} is not a deployment state`);
    return port.recordDeployment({ env, pointer, state, detail });
  };
  await record("in_progress", `deploying ${pointer.sha}`);
  try {
    await port.preflight({ env, dir });
    await port.migrate({ env, dir });
    await port.deploy({ env, dir });
    const failures = await port.smoke({ env, obligations });
    if (failures.length) {
      throw new Error(`smoke: ${failures.map((f) => `${f.id} (${f.url}): ${f.problems.join("; ")}`).join(" | ")}`);
    }
  } catch (e) {
    await record("failure", String(e?.message ?? e).slice(0, 140));
    throw e;
  }
  await record("success", `${env.name} runs ${pointer.sha} (${pointer.digest})`);
  return { obligations: obligations.length };
}

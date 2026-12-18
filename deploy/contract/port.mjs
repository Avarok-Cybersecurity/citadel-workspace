/**
 * The port: everything the pipeline (pipeline.mjs) asks of a provider, and nothing else. An
 * adapter -- Cloudflare + GitHub today (deploy/adapters/cloudflare) -- implements every operation;
 * the pipeline never calls a provider directly (SBIO).
 *
 *   describe()                         {name, botCheckScriptOrigin}: what smoke obligations need
 *   build({sha})                       {dir}: the deployable tree built from the commit, gates run
 *   hashFiles({dir})                   [{path, sha256}] of every file in the tree but artifact.json
 *   uploadArtifact({sha, dir, record}) stores the tree and its record, addressed by sha and digest
 *   fetchArtifact({sha})               {dir, record} of the stored artifact, or null when none is
 *   artifactVersion({dir})             the version.json the artifact's site serves
 *   preflight({env, dir})              refuses before anything changes: secrets, stores, audits
 *   migrate({env, dir})                applies the artifact's migrations to env's control database
 *   deploy({env, dir})                 makes env's compute run the artifact (no build)
 *   smoke({env, obligations})          asks each obligation; resolves to the failures
 *   recordDeployment({env, pointer, state, detail})   appends to env's deployment log;
 *                                      state is in_progress, success or failure
 *
 * `env` is always rules.mjs environmentOf: the contract's view, never the adapter's own config.
 */
export const PORT_OPERATIONS = Object.freeze([
  "describe", "build", "hashFiles", "uploadArtifact", "fetchArtifact", "artifactVersion",
  "preflight", "migrate", "deploy", "smoke", "recordDeployment",
]);

export const DEPLOYMENT_STATES = Object.freeze(["in_progress", "success", "failure"]);

/** `adapter`, once it is known to implement the whole port; throws naming what it lacks. */
export function assertPort(adapter) {
  const missing = PORT_OPERATIONS.filter((op) => typeof adapter?.[op] !== "function");
  if (missing.length) throw new Error(`port: the adapter does not implement ${missing.join(", ")}`);
  return adapter;
}

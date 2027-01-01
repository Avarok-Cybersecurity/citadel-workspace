/**
 * The suites a run owes only when its change touches what they test, in EVERY tier: the own jobs of
 * the agent, its messaging layer, the SDK and the docs engine, which ran in their own repositories
 * until those were folded in, and the VPN's full-tunnel test.
 *
 * This is not the fast tier (lib/fast-tier-plan.mjs), whose skipped jobs are still owed and run in
 * the merge queue. A suite named here as not needed is owed by nobody: the change cannot alter its
 * answer, and the run that last changed its inputs had to pass it. So the skip has to reach two
 * judges, which accept it and no other: validate.yml's `all-green`, and, through the run's
 * `validated-tree` record, Publish Images (lib/publish-validation-decision.mjs).
 *
 * Pure: scripts/fast-tier-plan.mjs does the reading and writing.
 */

/** How this is decided: a change here runs every suite. */
const PLAN = /^scripts\/(fast-tier-plan\.mjs|lib\/path-owned-suites(\.test)?\.mjs)$/;
/** How the agent's and ILM's jobs run. */
const CI = /^\.github\/(workflows\/(validate|agent|ilm)\.yml|actions\/)/;
/**
 * How the generated suites' jobs run (scripts/build-folded-workflows.mjs). Not validate.yml: it only
 * calls them, and an edit to it would otherwise cost the SDK's eleven jobs, five of them the
 * organisation's five macOS runners.
 */
const GENERATED = /^(\.github\/(workflows\/citadel-(protocol|docs)[\w-]*\.yml|actions\/no-nested-repos\/)|scripts\/ci\/workspace-is-folder\.sh$)/;

/**
 * What the VPN's full-tunnel test runs: the agent, the server and the helper, the server's shipped
 * settings, the TURN client that fills a relay, and its own workflow. Every crate compiled into them
 * is held to this by vpn-full-tunnel-is-required.test.mjs.
 */
const VPN_PROGRAMS = /^(citadel-(internal-service|protocol|workspace-(internal-service|server-kernel|types|executor)|support-signature|wake-notice)\/|tools\/release-sign\/|citadel-docs\/(Cargo\.toml$|crates\/cdoc-crdt\/)|docker\/workspace-server\/|deploy\/turn\/probe\/|Cargo\.(toml|lock)$|rust-toolchain(\.toml)?$|\.cargo\/)/;
const VPN_RUN = /^\.github\/(workflows\/vpn-full-tunnel\.yml$|actions\/(rust-toolchain|pinned-caddy|no-nested-repos)\/)/;

/**
 * validate.yml job id -> its `name:` (what the API calls the job when it is skipped) and the paths
 * that own it. The agent's workspace compiles the SDK by path, so a change there runs the agent's
 * suite too. ILM builds inside the agent's workspace, from its lock file, on two SDK crates. The SDK
 * and the docs engine depend on nothing above their own folders.
 */
export const PATH_OWNED = {
  'agent-suite': { name: 'Agent suite', paths: [PLAN, CI, /^citadel-(internal-service|protocol)\//] },
  'ilm-suite': {
    name: 'ILM suite',
    paths: [PLAN, CI, /^citadel-internal-service\/(intersession-layer-messaging\/|Cargo\.(toml|lock)$|\.cargo\/)/, /^citadel-protocol\/(Cargo\.toml$|citadel_(io|io_macros|logging)\/)/],
  },
  'sdk-suite': { name: 'SDK suite', paths: [PLAN, GENERATED, /^citadel-protocol\//] },
  'docs-engine-suite': { name: 'Docs engine suite', paths: [PLAN, GENERATED, /^citadel-docs\//] },
  'docs-engine-bench': { name: 'Docs engine benchmark', paths: [PLAN, GENERATED, /^citadel-docs\//] },
  'vpn-full-tunnel': { name: 'VPN full tunnel', paths: [PLAN, VPN_RUN, VPN_PROGRAMS] },
};

/**
 * The suites this change does not need, by job id.
 * @param {string[]|null} paths changed paths, root-relative; null when they could not be read,
 *   which needs every suite
 */
export function suitesNotNeeded(paths) {
  if (paths === null) return [];
  return Object.keys(PATH_OWNED).filter((id) => !paths.some((p) => PATH_OWNED[id].paths.some((re) => re.test(p))));
}

/** Whether `job` (the API's, of one run) is a suite that run's record says the plan did not need. */
export function skippedAsNotNeeded(job, record) {
  if (job.conclusion !== 'skipped' || !Array.isArray(record?.not_needed)) return false;
  return record.not_needed.some((id) => Object.hasOwn(PATH_OWNED, id) && PATH_OWNED[id].name === job.name);
}

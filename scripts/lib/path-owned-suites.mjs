/**
 * The suites a run owes only when its change touches what they test, in EVERY tier: the agent's and
 * its messaging layer's own jobs, which ran in their own repositories until those were folded in.
 *
 * This is not the fast tier (lib/fast-tier-plan.mjs), whose skipped jobs are still owed and run in
 * the merge queue. A suite named here as not needed is owed by nobody: the change cannot alter its
 * answer, and the run that last changed its inputs had to pass it. So the skip has to reach two
 * judges, which accept it and no other: validate.yml's `all-green`, and, through the run's
 * `validated-tree` record, Publish Images (lib/publish-validation-decision.mjs).
 *
 * Pure: scripts/fast-tier-plan.mjs does the reading and writing.
 */

/** Changes to how CI runs, or to how this is decided, run every suite. */
const ALWAYS = [
  /^\.github\/(workflows\/(validate|agent|ilm)\.yml|actions\/)/,
  /^scripts\/(fast-tier-plan\.mjs|lib\/path-owned-suites(\.test)?\.mjs)$/,
];

/**
 * validate.yml job id -> its `name:` (what the API calls the job when it is skipped) and the paths
 * that own it. The agent's workspace depends on nothing above its own folder, so that folder is the
 * whole of the agent suite's input. ILM builds inside that workspace, from its lock file.
 */
export const PATH_OWNED = {
  'agent-suite': { name: 'Agent suite', paths: [/^citadel-internal-service\//] },
  'ilm-suite': {
    name: 'ILM suite',
    paths: [/^citadel-internal-service\/(intersession-layer-messaging\/|Cargo\.(toml|lock)$|\.cargo\/)/],
  },
};

/**
 * The suites this change does not need, by job id.
 * @param {string[]|null} paths changed paths, root-relative; null when they could not be read,
 *   which needs every suite
 */
export function suitesNotNeeded(paths) {
  if (paths === null || paths.some((p) => ALWAYS.some((re) => re.test(p)))) return [];
  return Object.keys(PATH_OWNED).filter((id) => !paths.some((p) => PATH_OWNED[id].paths.some((re) => re.test(p))));
}

/** Whether `job` (the API's, of one run) is a suite that run's record says the plan did not need. */
export function skippedAsNotNeeded(job, record) {
  if (job.conclusion !== 'skipped' || !Array.isArray(record?.not_needed)) return false;
  return record.not_needed.some((id) => Object.hasOwn(PATH_OWNED, id) && PATH_OWNED[id].name === job.name);
}

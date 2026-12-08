/**
 * A deploy never rolls production back. Pure; scripts/deploy-never-rolls-back.mjs does the I/O.
 *
 * Deploy used to refuse any commit that was no longer master's head, so every merge failed the
 * Publish -> Deploy already in flight, and under a starved runner pool nothing deployed for hours.
 * The rule that matters is monotonic: a commit deploys when it is what production runs or
 * descends from it, on master. The `deploy-production` concurrency group (never cancelled)
 * serialises the runs, so the older commit deploys first and the newer one deploys on top.
 */

/** The deploy.yml job whose success means production runs that run's commit. */
export const DEPLOY_JOB = 'Deploy the site';
const TITLE = /^Deploy ([0-9a-f]{40})$/;

/**
 * The commit production runs: the newest Deploy run whose DEPLOY_JOB succeeded (a run whose later
 * check failed still deployed). Its title is deploy.yml's run-name, `Deploy <sha>`.
 * @param {{ title: string, jobs: { name: string, conclusion: string | null }[] }[]} runs newest first
 * @returns {string | null} null when no run ever deployed
 */
export function deployedSha(runs) {
  for (const run of runs) {
    if (!run.jobs.some((j) => j.name === DEPLOY_JOB && j.conclusion === 'success')) continue;
    const m = TITLE.exec(run.title);
    if (!m) throw new Error(`a run deployed, but its title '${run.title}' names no commit (deploy.yml run-name is 'Deploy <sha>')`);
    return m[1];
  }
  return null;
}

/**
 * What plan's clone says about the two commits. `git(args)` returns git's exit status.
 * @returns {{ onMaster: boolean, deployedKnown: boolean, descends: boolean }}
 */
export function ancestry(git, sha, deployed) {
  const ancestor = (a, b) => {
    const status = git(['merge-base', '--is-ancestor', a, b]);
    if (status !== 0 && status !== 1) throw new Error(`git merge-base --is-ancestor ${a} ${b} exited ${status}`);
    return status === 0;
  };
  const onMaster = ancestor(sha, 'origin/master');
  if (deployed === null) return { onMaster, deployedKnown: true, descends: true };
  const deployedKnown = git(['cat-file', '-e', `${deployed}^{commit}`]) === 0 && ancestor(deployed, 'origin/master');
  return { onMaster, deployedKnown, descends: deployedKnown && ancestor(deployed, sha) };
}

/** @returns {{ proceed: boolean, reason: string }} */
export function deployDecision({ sha, deployed, onMaster, deployedKnown, descends }) {
  if (!onMaster) return { proceed: false, reason: `${sha} is not on master: only master's history deploys` };
  if (deployed === null) return { proceed: true, reason: 'nothing has been deployed yet' };
  if (!deployedKnown) return { proceed: false, reason: `production runs ${deployed}, which is not in master's history; deploy by hand once to re-anchor it` };
  if (!descends) return { proceed: false, reason: `${sha} is older than ${deployed}, which is in production: deploying it would roll production back` };
  return { proceed: true, reason: sha === deployed ? `${sha} is what production runs` : `${sha} descends from ${deployed}, which is in production` };
}

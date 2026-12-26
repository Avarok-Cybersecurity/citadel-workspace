/**
 * The deploy workflow's order, as rules over its parsed job graph and deploy.sh's text.
 *
 * The agent's release cannot be taken back, so everything that can refuse the site's deploy runs
 * first: deploy.sh --preflight in the `site-preflight` job, which the tag and the release both
 * wait on. Run 44968283960 had it the other way: agent 0.14.2 was published, then Cloudflare
 * refused the site (code 10061) and the new agent stood beside the old site. Pure: the caller
 * reads the files (scripts/check-deploy-order.mjs).
 */
import { DEPLOY_JOB } from './deploy-never-rolls-back.mjs';

export const PREFLIGHT_JOB = 'site-preflight';
const ROLLBACK_GUARD = /\bscripts\/deploy-never-rolls-back\.mjs\b/;
const DEPLOY_ACTION = './.github/actions/tenant-worker-deploy';

/** Checks that can refuse a deploy, each of which must run before --preflight stops. */
export const REFUSALS = [
  ['the Stripe catalogue audit', /stripe-catalogue\.mjs/],
  ['the secrets check', /wrangler secret list/],
  ["the live Worker's Durable Object bindings", /check-do-bindings\.mjs/],
  ["wrangler's dry run", /\bwr deploy --dry-run\b/],
  ['the D1 migration plan', /\bd1 migrations list\b.*--remote/],
];
/** Commands that change Cloudflare, none of which may run before --preflight stops. */
export const CHANGES = [
  ['the D1 migrations', /\bd1 migrations apply\b/],
  // cf_retry (cf-retry.sh) may prefix a call; a change is still a change.
  ['the upload', /^\s*(cf_retry )?wr deploy(?!.*--dry-run)/],
  ['a secret write', /^\s*(cf_retry )?(wr|npx --no-install wrangler) secret (put|bulk|delete)\b/],
];

function closure(jobs, name, seen = new Set()) {
  const needs = jobs[name]?.needs;
  for (const n of needs === undefined ? [] : [needs].flat()) {
    // A need naming no job is no wait at all (GitHub refuses the workflow; this must not pass it).
    if (!seen.has(n) && jobs[n]) {
      seen.add(n);
      closure(jobs, n, seen);
    }
  }
  return seen;
}

const steps = (job) => job.steps ?? [];
const deployMode = (job) => steps(job).find((s) => s.uses === DEPLOY_ACTION)?.with?.mode;
const publishes = (job) => typeof job.uses === 'string' && job.uses.includes('release-agent.yml');
/**
 * A step that creates or moves the agent's release tag: the REST call itself, or the script that
 * makes it for deploy.yml's plan job. A tagging step neither matches is unchecked, so a workflow
 * with no match at all is refused below rather than passed.
 */
export const TAGGERS = [/git\/refs\b/, /scripts\/agent-release-tag\.mjs\b/];
const tags = (job) => steps(job).some((s) => typeof s.run === 'string' && TAGGERS.some((p) => p.test(s.run)));

/** Problems with the workflow's job graph; none means the order holds. */
export function workflowProblems(workflow) {
  const jobs = workflow?.jobs ?? {};
  const problems = [];
  if (deployMode(jobs[PREFLIGHT_JOB] ?? {}) !== 'preflight') {
    problems.push(`no '${PREFLIGHT_JOB}' job runs ${DEPLOY_ACTION} with mode: preflight`);
  }
  const releases = Object.keys(jobs).filter((n) => publishes(jobs[n]));
  if (releases.length === 0) problems.push('no job publishes the agent (release-agent.yml); the rules below would check nothing');
  if (!Object.keys(jobs).some((n) => tags(jobs[n]))) problems.push('no job creates the release tag (TAGGERS); the tag rule would check nothing');
  for (const name of Object.keys(jobs)) {
    const job = jobs[name];
    const upstream = closure(jobs, name);
    if ((publishes(job) || tags(job)) && !upstream.has(PREFLIGHT_JOB)) {
      problems.push(`'${name}' ${publishes(job) ? 'publishes the agent' : 'creates the release tag'} without waiting on '${PREFLIGHT_JOB}'`);
    }
    if (deployMode(job) !== 'deploy') continue;
    for (const required of [PREFLIGHT_JOB, 'plan', ...releases]) {
      if (!upstream.has(required)) problems.push(`'${name}' deploys the site without waiting on '${required}'`);
    }
    const condition = String(job.if ?? '');
    for (const required of [PREFLIGHT_JOB, 'plan']) {
      if (!condition.includes(`needs.${required}.result == 'success'`)) {
        problems.push(`'${name}' can deploy after '${required}' failed: its if does not require needs.${required}.result == 'success'`);
      }
    }
  }
  // Monotonic deploys: plan refuses a rollback (scripts/deploy-never-rolls-back.mjs), before any tag,
  // and reads production from the job named DEPLOY_JOB, so that job must keep its name.
  const plan = jobs.plan;
  const guard = plan ? steps(plan).findIndex((s) => typeof s.run === 'string' && ROLLBACK_GUARD.test(s.run)) : -1;
  if (guard < 0) problems.push("'plan' no longer refuses a deploy that would roll production back");
  else if (steps(plan).findIndex((s) => typeof s.run === 'string' && TAGGERS.some((p) => p.test(s.run))) < guard) {
    problems.push("'plan' tags before it refuses a rollback");
  }
  if (!Object.values(jobs).some((j) => j.name === DEPLOY_JOB && deployMode(j) === 'deploy')) {
    problems.push(`no deploying job is named '${DEPLOY_JOB}', the name the rollback check reads production from`);
  }
  problems.push(...promotionProblems(jobs, releases));
  const verify = Object.keys(jobs).find((n) => steps(jobs[n]).some((s) => typeof s.run === 'string' && s.run.includes('version.json')));
  if (!verify || !Object.keys(jobs).some((n) => deployMode(jobs[n]) === 'deploy' && closure(jobs, verify).has(n))) {
    problems.push('no job checks, after the deploy, that the site and the download agree');
  }
  return problems;
}

/** The step that makes the agent's release the latest, once the site is live. */
export const PROMOTER = /\bscripts\/agent-release-promote\.mjs\b/;
/** A step that reads which release is the latest (and so must follow the promotion). */
const LATEST_READER = /gh release view|releases\/latest/;
const runs = (step, pattern) => typeof step.run === 'string' && pattern.test(step.run);

/**
 * The agent is published as a prerelease, the site deploys, then the release is promoted to latest:
 * installed agents poll releases/latest and skip prereleases, so none installs a release before the
 * site that speaks its types is live. The site's deploy job never needs to write releases.
 */
function promotionProblems(jobs, releases) {
  const problems = [];
  for (const name of releases) {
    if (jobs[name].with?.prerelease !== true) {
      problems.push(`'${name}' publishes the agent as the latest release, not a prerelease promoted after the site deploys`);
    }
  }
  const deploys = Object.keys(jobs).filter((n) => deployMode(jobs[n]) === 'deploy');
  for (const name of deploys) {
    const job = jobs[name];
    if (job.permissions?.contents === 'write') problems.push(`'${name}' deploys the site with contents: write; only the promotion may write releases`);
    if (!String(job.if ?? '').includes("'needs-promotion'")) {
      problems.push(`'${name}' never deploys for needs-promotion, so a prerelease a failed deploy left would never be promoted`);
    }
  }
  const promoters = Object.keys(jobs).filter((n) => steps(jobs[n]).some((s) => runs(s, PROMOTER)));
  if (promoters.length === 0) problems.push('no job promotes the agent (scripts/agent-release-promote.mjs) after the site deploys');
  for (const name of promoters) {
    const upstream = closure(jobs, name);
    for (const d of deploys) {
      if (!upstream.has(d)) problems.push(`'${name}' promotes the agent without waiting on '${d}'`);
      else if (!String(jobs[name].if ?? '').includes(`needs.${d}.result == 'success'`)) {
        problems.push(`'${name}' promotes the agent without requiring needs.${d}.result == 'success'`);
      }
    }
  }
  for (const name of Object.keys(jobs)) {
    const at = steps(jobs[name]).findIndex((s) => runs(s, LATEST_READER));
    if (at < 0) continue;
    const promoted = steps(jobs[name]).findIndex((s) => runs(s, PROMOTER));
    const after = (promoted >= 0 && promoted < at) || promoters.some((p) => closure(jobs, name).has(p));
    if (!after) problems.push(`'${name}' reads the latest release before the promotion makes it this commit's agent`);
  }
  return problems;
}

/** Problems with deploy.sh's order around its --preflight stop. */
export function deployScriptProblems(text) {
  const lines = text.split('\n').map((l) => (/^\s*#/.test(l) ? '' : l));
  const stop = lines.findIndex((l) => /^if \[ "\$MODE" = preflight \]; then$/.test(l));
  if (stop < 0) return ['deploy.sh has no --preflight stop (`if [ "$MODE" = preflight ]; then`)'];
  const problems = [];
  const before = lines.slice(0, stop);
  for (const [what, pattern] of REFUSALS) {
    if (!before.some((l) => pattern.test(l))) problems.push(`deploy.sh runs ${what} after its --preflight stop, or not at all`);
  }
  for (const [what, pattern] of CHANGES) {
    const at = before.findIndex((l) => pattern.test(l));
    if (at >= 0) problems.push(`deploy.sh changes Cloudflare (${what}, line ${at + 1}) before its --preflight stop`);
  }
  if (!lines.slice(stop).some((l) => CHANGES[1][1].test(l))) problems.push('deploy.sh never uploads the Worker after its --preflight stop');
  return problems;
}

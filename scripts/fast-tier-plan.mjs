#!/usr/bin/env node
/**
 * validate.yml's `tier` job: whole suite, or the fast tier plus the heavy groups this PR owns
 * (lib/fast-tier-plan.mjs has the rule), and, in either, which path-owned suites the change does
 * not need (lib/path-owned-suites.mjs). Writes `full`, `groups`, `skippable` and `not_needed` to
 * $GITHUB_OUTPUT.
 *
 * A fast-tier run needs a pull_request event, CI_FAST_TIER=1 and no `full-ci` label. Its paths are
 * the PR merge commit's diff against its first parent (master), so the checkout needs depth 2.
 * The queue's run is judged against the commit it was stacked on (QUEUE_BASE). Any other event, and
 * anything this cannot read, runs the whole suite: unknown means "check more".
 *
 * Run locally (no event) it derives every group's owners and prints the full plan, which proves the
 * derivation still reads validate.yml.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FULL_PLAN, GROUPS, namedPaths, planFastTier } from './lib/fast-tier-plan.mjs';
import { derivedChecks, PARENT_WORKFLOW } from './lib/preflight-plan.mjs';
import { suitesNotNeeded } from './lib/path-owned-suites.mjs';
import { readJobs } from './lib/workflow-steps.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const lines = (text) => text.split('\n').map((l) => l.trim()).filter(Boolean);

/** group -> the gate scripts its jobs run and the tracked paths their steps name. */
export function derivedOwners() {
  const files = new Set(lines(git('ls-files')));
  const dirs = new Set([...files].flatMap((f) => f.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'))));
  const jobs = new Map(readJobs(readFileSync(join(ROOT, PARENT_WORKFLOW), 'utf8')).map((job) => [job.id, job]));
  const { checks } = derivedChecks(ROOT);
  const owners = {};
  for (const [group, ids] of Object.entries(GROUPS)) {
    const set = new Set();
    for (const id of ids) {
      const job = jobs.get(id);
      if (!job) throw new Error(`${PARENT_WORKFLOW} has no job '${id}' (fast-tier group '${group}')`);
      for (const path of namedPaths(job.steps, job.defaultWd, files, dirs)) set.add(path);
      for (const check of checks) if (check.script && check.sources.includes(`parent:${id}`)) set.add(check.script);
    }
    owners[group] = set;
  }
  return owners;
}

/** The PR merge commit's changed paths, or null when HEAD is not a two-parent merge. */
function mergeCommitPaths() {
  const parents = lines(git('rev-list', '--parents', '-n', '1', 'HEAD'))[0].split(' ').slice(1);
  if (parents.length !== 2) return null;
  return lines(git('diff', '--name-only', parents[0], 'HEAD'));
}

/** What this run's change is, whatever its tier, or null when the event does not say. */
function changedPaths(event, queueBase) {
  if (event === 'pull_request') return mergeCommitPaths();
  if (event === 'merge_group' && /^[0-9a-f]{40}$/.test(queueBase ?? '')) return lines(git('diff', '--name-only', queueBase, 'HEAD'));
  return null;
}

function main() {
  const { EVENT, FAST_TIER, FULL_CI_LABEL, QUEUE_BASE, GITHUB_OUTPUT } = process.env;
  const owners = derivedOwners();
  const fastEligible = EVENT === 'pull_request' && FAST_TIER === '1' && FULL_CI_LABEL !== 'true';
  const changed = changedPaths(EVENT, QUEUE_BASE);
  const notNeeded = suitesNotNeeded(changed);
  const paths = fastEligible ? changed : null;
  const plan = paths === null ? FULL_PLAN : planFastTier(paths, owners);
  const full = paths === null;
  console.log(`event=${EVENT ?? 'none'} CI_FAST_TIER=${FAST_TIER ?? 'unset'} full-ci label=${FULL_CI_LABEL ?? 'unset'} -> full=${full}`);
  if (fastEligible && paths === null) console.log('HEAD is not a two-parent PR merge commit: the whole suite runs');
  if (!full) console.log(`${paths.length} changed paths; heavy groups: ${plan.groups.join(', ') || 'none'}`);
  for (const line of plan.why) console.log(`  ${line}`);
  console.log(`suites not needed, decided by the path plan: ${notNeeded.join(', ') || 'none'}`);
  for (const [group, set] of Object.entries(owners)) console.log(`  ${group}: ${set.size} derived owners`);
  if (GITHUB_OUTPUT) {
    appendFileSync(GITHUB_OUTPUT, `full=${full}\ngroups=${JSON.stringify(plan.groups)}\nskippable=${JSON.stringify(plan.skippable)}\nnot_needed=${JSON.stringify(notNeeded)}\n`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

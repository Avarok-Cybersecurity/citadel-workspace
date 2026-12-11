#!/usr/bin/env node
// A job that starts Docker must not run before every cheap gate has passed.
//
// Measured on this repo: one parent PR run is ~1,281 runner-minutes, and the
// integration matrix is 87% of it. With no `needs:` edge, a PR that fails
// `cargo clippy` in 229 seconds still runs 55 Docker jobs — about 1,230
// runner-minutes spent on a change that cannot merge. That happened three
// times in a single day, each on a trivial `-D warnings` lint: a needless
// borrow, a dead-code gate, an unused import.
//
// The org shares 20 concurrent job slots across four repos, so this is not
// only waste — it is the queue everything else is waiting behind.
//
// Rule: any job whose steps, or whose called workflow's, mention `docker compose` must `needs:` every job
// that runs `cargo fmt`, `cargo clippy`, `eslint` or `tsc`, directly or through a job it needs.
//
// BOTH workflows. This read the parent's alone, and reported OK -- while the UI
// repository's `playwright-tests` and `integration-tests` sat on `needs:
// parent-ref` and nothing else. That is the same 47-leg Docker matrix, and all
// UI work lands in that repository, so a PR failing ESLint in 60 seconds still
// paid for fifty Docker legs. The parent's own defect was fixed and the
// sibling's was invisible to the gate written for it -- the shape this
// codebase produces most, and the fourth instance of it in one session.

// No js-yaml. This gate runs in the crate-coverage job, which installs nothing,
// so a dependency here dies on `Cannot find module 'js-yaml'` and takes every
// other gate in that job down with it. check-service-logs-are-captured made
// that mistake, then check-ci-job-timeouts made it again -- its header says
// "Third time" -- and this file made it a fourth, turning the whole job red on
// the run that was meant to prove this gate works.
//
// So the workflow is read as text. A GitHub workflow's shape is fixed enough:
// job keys are the only two-space-indented keys under `jobs:`, and everything
// belonging to a job is indented further. The counts below are asserted, so a
// file that stops matching fails loudly rather than reporting agreement it
// never established.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
/** The one validation workflow. (The UI repo had its own until it was folded into citadel-workspaces/.) */
const FILES = [join(root, '.github', 'workflows', 'validate.yml')];

/** job name -> { text: everything under it, needs: Set } */
function readJobs(source) {
  const jobs = new Map();
  let inJobs = false;
  let current = null;
  const lines = source.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^jobs:\s*$/.test(line)) { inJobs = true; continue; }
    if (!inJobs) continue;
    if (/^\S/.test(line)) { inJobs = false; continue; }
    const jobKey = line.match(/^ {2}([A-Za-z0-9_-]+):\s*$/);
    if (jobKey) { current = jobKey[1]; jobs.set(current, { commands: '', needs: new Set(), inRun: undefined }); continue; }
    if (current === null) continue;
    const job = jobs.get(current);
    // Only what the job RUNS, never its comments.
    //
    // Matching the raw job text classified integration-tests and
    // playwright-tests as cheap, because their comments mention eslint and
    // clippy -- and a job cannot need itself, so the gate then demanded
    // impossible edges. `run:` bodies and `uses:` values only, with trailing
    // comments stripped.
    if (job.inRun !== undefined && /\S/.test(line)) {
      const indent = line.length - line.trimStart().length;
      if (indent > job.inRun) {
        job.commands += `${line.split('#')[0]}\n`;
      } else {
        job.inRun = undefined;
      }
    }
    const run = line.match(/^(\s*)-?\s*run:\s*(.*)$/);
    if (run) {
      job.inRun = run[1].length;
      job.commands += `${run[2].split('#')[0]}\n`;
    }
    const uses = line.match(/^\s*-?\s*uses:\s*(\S+)/);
    if (uses) job.commands += `${uses[1]}\n`;
    if (/^ {4}uses:\s*\.\//.test(line)) job.callee = uses[1];
    // `needs: a` or `needs: [a, b]` on one line, or a block list beneath it.
    const inline = line.match(/^ {4}needs:\s*(.+)$/);
    if (inline) {
      for (const n of inline[1].replace(/[[\]]/g, '').split(',')) {
        const name = n.trim();
        if (name) job.needs.add(name);
      }
      continue;
    }
    if (/^ {4}needs:\s*$/.test(line)) {
      for (let j = i + 1; j < lines.length; j += 1) {
        const item = lines[j].match(/^ {6}-\s*(\S+)\s*$/);
        if (!item) break;
        job.needs.add(item[1]);
          i = j;
      }
    }
  }
  return jobs;
}

const stepsText = (job) => job.commands;

// Every job `name` waits for, through `needs:` chains: Tier 0's three parts are needed by
// `fast-gates`, which every expensive job needs, and a job cannot start before its needs' needs.
function waitsFor(jobs, name) {
  const seen = new Set();
  const queue = [...(jobs[name]?.needs ?? [])];
  while (queue.length) {
    const next = queue.pop();
    if (seen.has(next)) continue;
    seen.add(next);
    queue.push(...(jobs[next]?.needs ?? []));
  }
  return seen;
}

/** What a job starts, the jobs of a workflow it calls included (agent.yml's compose stack). */
function startsDocker(job) {
  if (EXPENSIVE.test(stepsText(job))) return true;
  if (!job.callee) return false;
  return [...readJobs(readFileSync(join(root, job.callee), 'utf8')).values()].some(startsDocker);
}

const CHEAP = /cargo\s+fmt|cargo\s+clippy|eslint|tsc\b/;
const EXPENSIVE = /docker\s+compose/;

// The one exemption, by name, in each workflow: the job that builds the integration stack.
// It is the critical path -- the agent's ~17-minute release compile -- and gating it behind the
// ~10 minutes of cheap gates made every test leg start at t~27. Started at t=0 it costs a
// lint-red change four build legs, not the fifty-odd test legs, which stay gated (and need it).
// Narrow on purpose: where a workflow has a job of that name, it must be the stack build (it
// runs `ci-stack.sh build`) and must run no test, or this check fails. A workflow without one
// exempts nothing.
const STARTS_AT_ONCE = 'integration-stack';
const STACK_BUILD = /ci-stack\.sh\s+build\b/;
const RUNS_TESTS = /npm\s+run\s+test|playwright\s+test|vitest|cargo\s+(test|nextest)/;

const failures = [];
let cheapSeen = 0;
let expensiveSeen = 0;

for (const file of FILES) {
  if (!existsSync(file)) {
    console.error(
      `${file} is missing.\n` +
        'It is the workflow this rule judges; a gate reading nothing would report agreement.',
    );
    process.exit(1);
  }
  const label = relative(root, file);
  const jobs = Object.fromEntries(readJobs(readFileSync(file, 'utf8')));

  const cheapJobs = Object.entries(jobs)
    .filter(([, j]) => CHEAP.test(stepsText(j)))
    .map(([name]) => name);
  const expensiveJobs = Object.entries(jobs)
    .filter(([, j]) => startsDocker(j))
    .map(([name]) => name);

  // Per file, because a workflow with no expensive job is fine but a workflow
  // where the match stopped working is not.
  if (cheapJobs.length === 0 || expensiveJobs.length === 0) {
    console.error(
      `${label}: found ${cheapJobs.length} cheap and ${expensiveJobs.length} expensive ` +
        'jobs; this check verified nothing there.',
    );
    process.exit(1);
  }
  cheapSeen += cheapJobs.length;
  expensiveSeen += expensiveJobs.length;

  const exempt = jobs[STARTS_AT_ONCE];
  if (exempt && (!STACK_BUILD.test(stepsText(exempt)) || RUNS_TESTS.test(stepsText(exempt)))) {
    console.error(
      `${label}: '${STARTS_AT_ONCE}' is exempt from this rule only as the stack build, and ` +
        'it does not run `ci-stack.sh build`, or it runs tests. Fix the job or the exemption.',
    );
    process.exit(1);
  }

  for (const name of expensiveJobs) {
    if (name === STARTS_AT_ONCE) continue;
    const declared = waitsFor(jobs, name);
    const missing = cheapJobs.filter((c) => c !== name && !declared.has(c));
    if (missing.length) {
      failures.push(
        `${label}: ${name} starts Docker without waiting for: ${missing.join(', ')}\n` +
          `      A failure in any of those still costs this job's full matrix.`,
      );
    }
  }
}

if (failures.length) {
  console.error('Expensive jobs run before cheap gates have reported:\n');
  for (const f of failures) console.error('  ' + f + '\n');
  console.error("Add the missing job(s) to that job's `needs:`.");
  process.exit(1);
}

console.log(
  `OK: all ${expensiveSeen} Docker job(s) across ${FILES.length} workflow(s) wait for all ` +
    `${cheapSeen} cheap gate(s).`,
);

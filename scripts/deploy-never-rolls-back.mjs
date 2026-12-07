#!/usr/bin/env node
/**
 * deploy.yml's plan: refuse a commit that would roll production back (lib/deploy-never-rolls-back.mjs
 * holds the rule). Production is read from Deploy's own run history: the newest run whose
 * "Deploy the site" job succeeded.
 *
 * Env (all required): SHA, the commit to deploy; GITHUB_REPOSITORY; GITHUB_RUN_ID, this run, left
 * out of the history; GH_TOKEN with actions: read. Writes sha=<SHA> to GITHUB_OUTPUT when it may
 * proceed. Run from a clone with master's history (fetch-depth 0).
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { ancestry, deployDecision, deployedSha } from './lib/deploy-never-rolls-back.mjs';

const need = (name) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};
const [sha, repo, runId] = [need('SHA'), need('GITHUB_REPOSITORY'), need('GITHUB_RUN_ID')];
const api = (path) => JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
const PAGES = 10;

/** Completed Deploy runs, newest first, each with its jobs: fetched only until one deployed. */
function production() {
  for (let page = 1; page <= PAGES; page++) {
    const { workflow_runs: runs } = api(`repos/${repo}/actions/workflows/deploy.yml/runs?status=completed&per_page=50&page=${page}`);
    for (const run of runs) {
      if (String(run.id) === runId) continue;
      const { jobs } = api(`repos/${repo}/actions/runs/${run.id}/jobs?per_page=100`);
      const found = deployedSha([{ title: run.display_title, jobs }]);
      if (found) return found;
    }
    if (runs.length < 50) return null;
  }
  throw new Error(`no deployed run among the newest ${PAGES * 50} Deploy runs; refusing rather than guessing`);
}

const git = (args) => {
  try {
    execFileSync('git', args, { stdio: 'ignore' });
    return 0;
  } catch (error) {
    if (typeof error.status !== 'number') throw error;
    return error.status;
  }
};

const deployed = production();
const decision = deployDecision({ sha, deployed, ...ancestry(git, sha, deployed) });
console.log(`production: ${deployed ?? '(nothing deployed)'}; this run: ${sha}`);
if (!decision.proceed) {
  console.error(`::error::${decision.reason}`);
  process.exit(1);
}
console.log(`deploying: ${decision.reason}`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `sha=${sha}\n`);

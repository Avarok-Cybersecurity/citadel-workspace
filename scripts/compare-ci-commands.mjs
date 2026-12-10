#!/usr/bin/env node
/**
 * Does every check a workflow ran at <ref> still run in the working tree's copy?
 *
 *   node scripts/compare-ci-commands.mjs <git-ref> [workflow]     (default .github/workflows/validate.yml)
 *
 * Reads both versions with lib/ci-commands.mjs (matrix rows, integration batches and the local
 * workflows a job calls expanded, each
 * command keyed by runner and directory) and prints what the new one no longer runs, what it adds,
 * and where a command's environment changed. Exits 1 if a command that runs a test or a gate is
 * missing: that is lost coverage, whatever else changed. Setup and reporting commands that moved or
 * changed are listed for review, not failed.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compareInventories, executedCommands } from './lib/ci-commands.mjs';
import { readJobs } from './lib/workflow-steps.mjs';

const ROOT = join(import.meta.dirname, '..');
const [ref, workflow = '.github/workflows/validate.yml'] = process.argv.slice(2);
if (!ref) {
  console.error('usage: node scripts/compare-ci-commands.mjs <git-ref> [workflow]');
  process.exit(2);
}

const beforeText = execFileSync('git', ['show', `${ref}:${workflow}`], { cwd: ROOT, encoding: 'utf8' });
const afterText = readFileSync(join(ROOT, workflow), 'utf8');
const at = (path) => execFileSync('git', ['show', `${ref}:${path.replace(/^\.\//, '')}`], { cwd: ROOT, encoding: 'utf8' });
const before = executedCommands(beforeText, at);
const after = executedCommands(afterText, (path) => readFileSync(join(ROOT, path), 'utf8'));
const result = compareInventories(before, after);

const show = (c) => `    [${c.runsOn}] (${c.wd}) ${c.command.split('\n').join(' ⏎ ').slice(0, 200)}  {${[...c.jobs].join(', ')}}`;
/** Jobs as GitHub runs them: one per matrix row (a reusable workflow's own jobs count as one). */
const jobsOf = (text) => readJobs(text).reduce((n, job) => n + job.rows.length, 0);
const specs = (list) => new Set(list.filter((c) => /^npm run test:/.test(c.command)).map((c) => c.command)).size;

console.log(`${workflow}: ${ref} runs ${result.before} distinct commands in ${jobsOf(beforeText)} jobs; this tree runs ${result.after} in ${jobsOf(afterText)}.`);
console.log(`Integration specs (npm run test:*): ${specs(before)} before, ${specs(after)} after.`);
console.log(`\nNo longer run (${result.missing.length}; ${result.checksMissing.length} of them tests or gates):`);
for (const c of result.missing) console.log(show(c));
console.log(`\nNewly run (${result.added.length}):`);
for (const c of result.added) console.log(show(c));
console.log(`\nSame command, different environment (${result.envChanged.length}):`);
for (const c of result.envChanged) console.log(`${show(c)}\n      before: ${c.before.join(' | ') || '(none)'}\n      after:  ${c.after.join(' | ') || '(none)'}`);
console.log('\nCoverage-neutral rewrites applied to both sides: a complete --shard=k/N set is the whole suite; --global-timeout is a budget.');

if (result.checksMissing.length > 0) {
  console.error(`\nFAIL: ${result.checksMissing.length} test or gate command(s) that ${ref} ran are run by no job here.`);
  process.exit(1);
}
console.log(`\nOK: every test and gate command ${ref} ran still runs, on the same runner, in the same directory.`);

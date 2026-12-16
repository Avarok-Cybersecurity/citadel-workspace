#!/usr/bin/env node
/**
 * The SDK's and the docs engine's own CI jobs, run here from their folders' own workflow files.
 *
 *   node scripts/build-folded-workflows.mjs           write them
 *   node scripts/build-folded-workflows.mjs --check   fail when one is stale, or a folder has a
 *                                                     workflow scripts/folded-workflows.json leaves out
 *
 * GitHub runs only the root's .github/workflows, so a workflow in a folder is a file nobody runs.
 * Copying the jobs by hand would leave two versions, and a test added to the folder's would pass
 * here by never running.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { foldedWorkflow, unaccounted } from './lib/folded-workflow.mjs';
import { failer, writeOrCheck } from './lib/wasm-glue-vendor.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TAG = 'build-folded-workflows';
const fail = failer(TAG);
const [mode, ...rest] = process.argv.slice(2);
if (rest.length > 0 || (mode !== undefined && mode !== '--check')) fail('usage: build-folded-workflows.mjs [--check]');

const { folders } = JSON.parse(readFileSync(join(ROOT, 'scripts', 'folded-workflows.json'), 'utf8'));
const exported = JSON.parse(readFileSync(join(ROOT, 'scripts', 'folded-sources.json'), 'utf8')).folded.filter((f) => f.export).map((f) => f.path);
const workflowsOf = (folder) => join(ROOT, folder, '.github', 'workflows');

const files = {};
const problems = [];
for (const { folder, generated, upstream } of folders) {
  if (!exported.includes(folder)) problems.push(`${folder} is not an exported folder of scripts/folded-sources.json`);
  const { unlisted, gone, twice } = unaccounted(readdirSync(workflowsOf(folder)).filter((f) => /\.ya?ml$/.test(f)), { generated, upstream });
  for (const file of unlisted) problems.push(`${folder}/.github/workflows/${file} runs nowhere: add it to scripts/folded-workflows.json, generated or upstream`);
  for (const file of gone) problems.push(`scripts/folded-workflows.json names ${folder}/.github/workflows/${file}, which is gone`);
  for (const file of twice) problems.push(`scripts/folded-workflows.json names ${folder}/.github/workflows/${file} twice`);
  if (gone.length > 0) continue;
  for (const how of generated) {
    files[join(ROOT, '.github', 'workflows', how.to)] = Buffer.from(foldedWorkflow(readFileSync(join(workflowsOf(folder), how.from), 'utf8'), { folder, ...how }));
  }
}
if (folders.length === 0) problems.push('scripts/folded-workflows.json names no folder');
if (problems.length > 0) fail(problems.join('\n  '));
writeOrCheck({ root: ROOT, files, check: mode === '--check', fail, tag: TAG, rebuild: 'node scripts/build-folded-workflows.mjs' });

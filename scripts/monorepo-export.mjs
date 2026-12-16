#!/usr/bin/env node
/**
 * Sends a folder of this repository back to the public repository it came from, as a branch.
 *
 *   node scripts/monorepo-export.mjs report
 *       per folder: what changed since its last export, and whether that is worth an export
 *   node scripts/monorepo-export.mjs branch <folder> --clone <dir> --name <branch>
 *       a branch in <dir> (a clone of the public repository) whose tree is the folder
 *   node scripts/monorepo-export.mjs record <folder> --clone <dir> --parent <commit> --upstream <commit>
 *       after that branch merged: the new base, once both commits hold the same tree
 *   node scripts/monorepo-export.mjs publish-check <cargo workspace> --target-dir <dir> [--verify]
 *       publish order, versions that must move, and what crates.io would refuse or lose
 *
 * It never pushes and never publishes: those are the reader's next steps, and it prints them.
 * Folders and their bases: scripts/folded-sources.json.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { folderNamed, parseConfig, withBase } from './lib/monorepo-config.mjs';
import { agreedBase, changeSince, exportBranch } from './lib/export-io.mjs';
import { reportChange } from './lib/export-report.mjs';
import { cratesOf, patchedReach, planPublish } from './lib/publish-plan.mjs';
import { crateContents, metadataOf, packageCrates, publishedCrate, publishedVersions, sameContents } from './lib/publish-io.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = join(ROOT, 'scripts', 'folded-sources.json');
const text = { type: 'string' };
const { values, positionals: [command, target] } = parseArgs({
  allowPositionals: true,
  options: { clone: text, name: text, parent: text, upstream: text, 'target-dir': text, verify: { type: 'boolean' } },
});

function need(...names) {
  const missing = names.filter((n) => values[n] === undefined).map((n) => `--${n}`);
  if (target === undefined) missing.unshift('its argument');
  if (missing.length > 0) throw new Error(`${command} needs ${missing.join(', ')}`);
}

function report(config) {
  if (config.folders.length === 0) console.log('No folder has an export in scripts/folded-sources.json.');
  for (const entry of config.folders) {
    const { rows, commits } = changeSince(ROOT, entry);
    const r = reportChange(rows, config.substantial);
    console.log(`${entry.folder} -> ${entry.repo}: ${commits.length} commits, ${r.files} files since ${entry.base.parent?.slice(0, 12) ?? 'the fold'}`);
    console.log(`  lines: ${Object.entries(r.lines).map(([kind, n]) => `${kind} ${n}`).join(', ')}`);
    console.log(`  ${r.substantial ? `export it: ${r.reasons.join('; ')}` : 'not substantial'}`);
  }
}

function branch(config) {
  need('clone', 'name');
  const entry = folderNamed(config, target);
  const clone = resolve(values.clone);
  const made = exportBranch({ root: ROOT, clone, entry, parentRepo: config.parentRepo, name: values.name });
  console.log(`${values.name} in ${clone}: ${made.commit}, tree ${made.tree}, from ${made.commits} commits up to ${made.head}`);
  console.log(`\nNext, by hand:\n  git -C ${clone} push origin ${values.name}\n  gh pr create -R ${entry.repo} --base ${entry.branch} --head ${values.name}`);
  console.log(`After it merges:\n  node scripts/monorepo-export.mjs record ${entry.folder} --clone ${clone} --parent ${made.head} --upstream <merged commit>`);
}

function record(config) {
  need('clone', 'parent', 'upstream');
  const entry = folderNamed(config, target);
  const base = agreedBase({ root: ROOT, clone: resolve(values.clone), entry, parent: values.parent, upstream: values.upstream });
  writeFileSync(CONFIG, withBase(readFileSync(CONFIG, 'utf8'), entry.folder, base));
  console.log(`${entry.folder}: base is now ${base.parent} = ${entry.repo}@${base.upstream}`);
}

async function publishCheck() {
  need('target-dir');
  const dir = resolve(target);
  const metadata = metadataOf(dir);
  const crates = cratesOf(metadata);
  const publishable = crates.filter((c) => c.publishable);
  const archives = packageCrates(dir, crates, { verify: values.verify === true, targetDir: resolve(values['target-dir']) });
  const versions = new Map();
  for (const c of publishable) versions.set(c.name, await publishedVersions(c.name));
  const differs = new Set();
  for (const c of publishable) {
    const checksum = versions.get(c.name).get(c.version);
    if (checksum === undefined) continue;
    const theirs = crateContents(await publishedCrate(c.name, c.version, checksum));
    if (!sameContents(theirs, crateContents(archives.get(c.name)))) differs.add(c.name);
  }
  const plan = planPublish(crates, { published: new Map([...versions].map(([n, v]) => [n, new Set(v.keys())])), differs });
  const list = (items) => (items.length > 0 ? items.join(', ') : 'none');
  console.log(`\nOrder: ${list(plan.order)}`);
  console.log(`Ready at the version they have: ${list(plan.publish)}`);
  console.log(`Ready once a dependency has moved: ${list(plan.waits.map((w) => `${w.name} (after ${w.on.join(', ')})`))}`);
  console.log(`New names on crates.io: ${list(plan.isNew)}`);
  console.log(`Need a version bump first:${plan.bump.map((b) => `\n  ${b.name} ${b.version}: ${b.reason}`).join('') || ' none'}`);
  for (const p of patchedReach(metadata)) console.log(`Patched here, stock for crates.io users: ${p.crate} ${p.version}, reaching ${list(p.reaches)}`);
  if (plan.blockers.length > 0) throw new Error(`cannot be published:\n  ${plan.blockers.join('\n  ')}`);
  console.log('\nNothing was published.');
}

try {
  const commands = { report, branch, record, 'publish-check': publishCheck };
  if (!Object.hasOwn(commands, command ?? '')) throw new Error(`expected one of: ${Object.keys(commands).join(', ')}`);
  await commands[command](parseConfig(readFileSync(CONFIG, 'utf8')));
} catch (error) {
  console.error(`monorepo-export: ${error.message}`);
  process.exit(1);
}

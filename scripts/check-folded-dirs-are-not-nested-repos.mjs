#!/usr/bin/env node
/**
 * Every folder folded into this repository (scripts/folded-sources.json) is its plain files, and
 * nothing is a submodule.
 *
 * Each was a repository of its own. The persistent Mac runners kept the UI submodule's pointer file
 * (`citadel-workspaces/.git`) and the module directory it names after the fold, because
 * `actions/checkout` with `clean: true` removes neither. Every git command run inside the UI then
 * answered from that dead repository: `git ls-files src` listed 3995 stale paths and none of the
 * files added since, so each UI gate that lists files with git passed on code it never saw.
 *
 * So inside every folded folder git's toplevel is this repository's and no `.git` exists, and the
 * index holds no gitlink and no `.gitmodules`: every script and workflow here checks out, lists and
 * hashes files as if there were none, and a submodule added back would be skipped in silence.
 * The cleanup is scripts/clean-folded-checkouts.mjs.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const toplevel = (cwd) => realpathSync(git(cwd, 'rev-parse', '--show-toplevel').trim());

const folded = JSON.parse(readFileSync(join(ROOT, 'scripts', 'folded-sources.json'), 'utf8')).folded.map((f) => f.path);
const problems = [];
const repoRoot = toplevel(ROOT);
for (const path of folded) {
  const dir = join(ROOT, path);
  if (!existsSync(dir)) {
    problems.push(`${path}/ is missing.`);
    continue;
  }
  const marker = join(dir, '.git');
  if (existsSync(marker)) {
    problems.push(`${path}/.git exists (a ${lstatSync(marker).isDirectory() ? 'directory' : 'file'}), so git inside ${path}/ answers from ${toplevel(dir)}.`);
  } else if (toplevel(dir) !== repoRoot) {
    problems.push(`git inside ${path}/ resolves to ${toplevel(dir)}, not this repository (${repoRoot}).`);
  }
}

const tracked = git(ROOT, 'ls-files', '-s', '-z').split('\0').filter(Boolean);
for (const line of tracked) {
  const [meta, path] = line.split('\t');
  if (meta.startsWith('160000 ')) problems.push(`${path} is recorded as a submodule.`);
  if (path === '.gitmodules') problems.push('.gitmodules is tracked.');
}

if (folded.length === 0 || tracked.length === 0) problems.push('no folded folder or no tracked file was listed, so nothing was checked.');
if (problems.length > 0) {
  console.error('FAIL: part of this tree is, or is recorded as, another git repository.');
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error('  fix for a leftover checkout: node scripts/clean-folded-checkouts.mjs (it deletes nothing of yours).');
  process.exit(1);
}
console.log(`ok: ${folded.join(', ')} belong to ${repoRoot}; none of ${tracked.length} tracked paths is a submodule.`);

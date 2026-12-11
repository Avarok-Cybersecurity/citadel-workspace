#!/usr/bin/env node
/**
 * Takes a checkout that still holds a submodule this repository has since folded in as plain files
 * (scripts/folded-sources.json) across the fold. Safe to run twice; does nothing when there is
 * nothing to do.
 *
 *   A person's clone, before the pull that brings the fold (git refuses that pull until this ran):
 *     git fetch origin
 *     git show origin/master:scripts/clean-folded-checkouts.mjs | node --input-type=module -
 *     git pull
 *
 *   A CI runner, right after actions/checkout: .github/actions/no-nested-repos runs it --ci-runner.
 *
 * For a person it deletes nothing. It stops, changing nothing anywhere, when any of those
 * checkouts has uncommitted changes, a commit on no remote branch, a stash or a linked worktree.
 * Otherwise it moves the old checkout into this worktree's git directory and leaves the submodule's
 * own repository (.git/modules/<path>) where it is; it prints both paths, to delete by hand.
 * If the fold was checked out over the submodule already (a forced checkout), the files are this
 * repository's and only the nested `.git` pointer file is removed.
 *
 * --ci-runner also deletes the submodule's repository, its config section and what its checkout
 * left untracked: a persistent runner keeps all three, and with the pointer file in place every git
 * command inside the folder answers from the dead repository, so a gate that lists files with git
 * passed on a snapshot it was not asked about. It is refused outside GitHub Actions.
 *
 * One file with no imports of ours, because a checkout that predates it has to run it through a pipe.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';

const LIST = 'scripts/folded-sources.json';
const ARGS = process.argv.slice(2).filter((a) => a !== '-');

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }).trimEnd();
const lines = (text) => text.split('\n').filter(Boolean);
function stop(message) {
  console.error(`clean-folded-checkouts: ${message}`);
  process.exit(1);
}

const unknown = ARGS.filter((a) => a !== '--ci-runner');
if (unknown.length > 0) stop(`unknown argument ${unknown.join(' ')}; the only one is --ci-runner.`);
const ciRunner = ARGS.includes('--ci-runner');
const ROOT = realpathSync(git(process.cwd(), 'rev-parse', '--show-toplevel'));
if (ciRunner && (process.env.GITHUB_ACTIONS !== 'true' || !process.env.GITHUB_WORKSPACE || realpathSync(process.env.GITHUB_WORKSPACE) !== ROOT)) {
  stop('--ci-runner deletes without asking, so it runs only in a GitHub Actions workspace. Without it, nothing of yours is deleted.');
}
const GIT_DIR = git(ROOT, 'rev-parse', '--absolute-git-dir');

const list = existsSync(join(ROOT, LIST)) ? readFileSync(join(ROOT, LIST), 'utf8') : git(ROOT, 'show', `origin/master:${LIST}`);
const folded = JSON.parse(list).folded.map((f) => f.path);
if (folded.length === 0) stop(`${LIST} names no folder, so nothing was checked.`);
// Innermost first: a nested checkout is judged, and moved, inside the one that holds it.
const paths = [...folded].sort((a, b) => b.length - a.length);

const has = (path) => { try { lstatSync(path); return true; } catch { return false; } };
const nested = paths.filter((p) => has(join(ROOT, p, '.git')));
/** Whether HEAD records the folder as a submodule, so its files are the submodule's, not ours. */
const isGitlink = (path) => lines(git(ROOT, 'ls-tree', 'HEAD', '--', path)).some((l) => l.startsWith('160000 '));
/** The folder, or the outermost folded one holding it: what HEAD can record as a gitlink. */
const outermost = (path) => folded.filter((p) => path === p || path.startsWith(`${p}/`)).sort((a, b) => a.length - b.length)[0];

/** Why a person's nested checkout must not be touched; empty when everything in it is on its remote. */
function unsafe(path) {
  const sub = join(ROOT, path);
  const why = [];
  if (!lstatSync(join(sub, '.git')).isFile()) why.push('it is a clone of its own, not a submodule; move it out of this tree by hand');
  const children = paths.filter((p) => p.startsWith(`${path}/`)).map((p) => `:(exclude)${p.slice(path.length + 1)}`);
  // Where the fold is already checked out over it, the submodule's index no longer describes the
  // files, so the working tree is judged by this repository and the submodule only by what it staged.
  const dirty = isGitlink(outermost(path))
    ? git(sub, 'status', '--porcelain', '--ignore-submodules=all', '--', '.', ...children)
    : [git(ROOT, 'status', '--porcelain', '--', path), git(sub, 'diff', '--cached', '--name-only', '--ignore-submodules=all')].filter(Boolean).join('\n');
  if (dirty) why.push(`uncommitted changes:\n        ${lines(dirty).slice(0, 10).join('\n        ')}`);
  const unpushed = lines(git(sub, 'rev-list', '--max-count=5', '--oneline', 'HEAD', '--branches', '--tags', '--not', '--remotes'));
  if (unpushed.length > 0) why.push(`commits on no remote branch:\n        ${unpushed.join('\n        ')}`);
  const stashes = lines(git(sub, 'stash', 'list'));
  if (stashes.length > 0) why.push(`${stashes.length} stash(es)`);
  const worktrees = lines(git(sub, 'worktree', 'list', '--porcelain')).filter((l) => l.startsWith('worktree ')).length;
  if (worktrees > 1) why.push(`${worktrees - 1} linked worktree(s) (git -C ${path} worktree list)`);
  return why;
}

function forPerson() {
  const refusals = nested.map((path) => [path, unsafe(path)]).filter(([, why]) => why.length > 0);
  if (refusals.length > 0) {
    for (const [path, why] of refusals) for (const w of why) console.error(`  - ${path}: ${w}`);
    stop('stopped; nothing was changed. Commit and push (or move) the work above first.');
  }
  const kept = [];
  for (const path of nested) {
    const dir = join(ROOT, path);
    if (!has(dir)) continue;
    kept.push(git(dir, 'rev-parse', '--absolute-git-dir'));
    rmSync(join(dir, '.git'));
    if (path !== outermost(path) || !isGitlink(path)) continue;
    const to = join(GIT_DIR, 'folded-checkouts', `${path}-${Date.now()}`);
    mkdirSync(dirname(to), { recursive: true });
    renameSync(dir, to);
    mkdirSync(dir); // an unpopulated submodule is an empty directory
    kept.push(to);
  }
  console.log(`clean-folded-checkouts: ${nested.length} old submodule checkout(s) taken out of the tree (${nested.join(', ')}).`);
  console.log(`  Kept; delete once you have looked:\n    ${[...new Set(kept)].join('\n    ')}`);
}

function forRunner() {
  const removed = [];
  const drop = (path, what) => { rmSync(path, { recursive: true, force: true }); removed.push(what); };
  for (const path of nested) {
    drop(join(ROOT, path, '.git'), `${path}/.git`);
  }
  // With its own .git gone the folder is this repository's: what the submodule left is untracked.
  for (const path of new Set(nested.map(outermost))) git(ROOT, 'clean', '-ffdxq', '--', path);
  for (const path of folded) {
    const modules = join(GIT_DIR, 'modules', path);
    if (has(modules)) drop(modules, `.git/modules/${path}`);
    const section = `submodule.${path}`;
    const keys = (() => { try { return git(ROOT, 'config', '--local', '--name-only', '--get-regexp', '^submodule\\.'); } catch { return ''; } })();
    if (lines(keys).some((key) => key.startsWith(`${section}.`))) {
      git(ROOT, 'config', '--local', '--remove-section', section);
      removed.push(`config ${section}`);
    }
  }
  console.log(`clean-folded-checkouts: ${folded.length} folded folder(s) checked; removed ${removed.length ? removed.join(', ') : 'nothing'}.`);
}

if (ciRunner) {
  if (folded.map(outermost).some(isGitlink)) stop('HEAD still records a folded folder as a submodule; this commit predates the fold.');
  forRunner();
} else if (nested.length === 0) {
  console.log(`clean-folded-checkouts: ${folded.length} folded folder(s) checked; none is a nested repository, nothing to do.`);
} else {
  forPerson();
}

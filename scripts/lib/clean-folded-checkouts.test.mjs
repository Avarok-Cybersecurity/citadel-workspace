/**
 * scripts/clean-folded-checkouts.mjs over real repositories: a clone with a populated submodule (and
 * one inside it) crosses to a commit where both are plain files, for a person and for a CI runner.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { scratchGit } from './scratch-git.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'clean-folded-checkouts.mjs');
const SCRATCH = realpathSync(mkdtempSync(join(tmpdir(), 'unfold-')));
process.on('exit', () => rmSync(SCRATCH, { recursive: true, force: true }));
const { git, env } = scratchGit(SCRATCH);
const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const list = JSON.stringify({ folded: [{ path: 'agent' }, { path: 'agent/ilm' }] });

/** origin has `master` (submodules) and `fold` (plain files, agent/old.txt gone); `work` is a populated clone of master. */
function world() {
  const root = mkdtempSync(join(SCRATCH, 'w-'));
  const repo = (name) => { const dir = join(root, name); git(root, 'init', '-q', '-b', 'master', dir); return dir; };
  const commit = (dir, message) => { git(dir, 'add', '.'); git(dir, 'commit', '-q', '-m', message); };
  const ilm = repo('ilm');
  put(join(ilm, 'i.txt'), 'i\n');
  commit(ilm, 'ilm');
  const agent = repo('agent');
  put(join(agent, 'a.txt'), 'a\n');
  put(join(agent, 'old.txt'), 'old\n');
  put(join(agent, '.gitignore'), 'built\n');
  git(agent, 'submodule', '--quiet', 'add', ilm, 'ilm');
  commit(agent, 'agent');
  const origin = repo('origin');
  git(origin, 'submodule', '--quiet', 'add', agent, 'agent');
  commit(origin, 'base');
  git(origin, 'checkout', '-q', '-b', 'fold');
  git(origin, 'rm', '-q', '--cached', 'agent', '.gitmodules');
  for (const gone of ['.gitmodules', 'agent']) rmSync(join(origin, gone), { recursive: true });
  put(join(origin, 'agent', 'a.txt'), 'a, after the fold\n');
  put(join(origin, 'agent', '.gitignore'), 'built\n');
  put(join(origin, 'agent', 'ilm', 'i.txt'), 'i\n');
  put(join(origin, 'scripts', 'folded-sources.json'), list);
  commit(origin, 'fold');
  git(origin, 'checkout', '-q', '-f', 'master');
  const work = join(root, 'work');
  git(root, 'clone', '-q', origin, work);
  git(work, 'submodule', '--quiet', 'update', '--init', '--recursive');
  // The script reads the list from origin/master while the checkout predates it.
  git(work, 'update-ref', 'refs/remotes/origin/master', 'origin/fold');
  put(join(work, 'agent', 'built', 'x'), 'ignored build output\n');
  return work;
}
const clean = (cwd, args = [], extra = {}) => spawnSync('node', ['--input-type=module', '-', ...args], { cwd, input: readFileSync(SCRIPT, 'utf8'), encoding: 'utf8', env: { ...env, ...extra } });
const runner = (cwd) => clean(cwd, ['--ci-runner'], { GITHUB_ACTIONS: 'true', GITHUB_WORKSPACE: cwd });
const toplevel = (cwd) => realpathSync(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, env, encoding: 'utf8' }).trim());

test('a person: the pull is refused before, works after, and nothing was deleted', () => {
  const work = world();
  assert.throws(() => git(work, 'checkout', '-q', 'fold'), /would be overwritten/);
  const out = clean(work);
  assert.equal(out.status, 0, out.stderr);
  git(work, 'checkout', '-q', 'fold');
  assert.equal(git(work, 'status', '--porcelain'), '');
  assert.equal(readFileSync(join(work, 'agent', 'a.txt'), 'utf8'), 'a, after the fold\n');
  assert.equal(toplevel(join(work, 'agent', 'ilm')), work);
  const kept = /^ {4}(\S*folded-checkouts\S*)$/m.exec(out.stdout)[1];
  assert.equal(readFileSync(join(kept, 'built', 'x'), 'utf8'), 'ignored build output\n');
  assert.ok(existsSync(join(work, '.git', 'modules', 'agent')), 'the submodule repository stays');
  const again = clean(work);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /nothing to do/);
});

for (const [what, make, says] of [
  ['an uncommitted change', (a) => put(join(a, 'a.txt'), 'mine\n'), /uncommitted changes/],
  ['an untracked file', (a) => put(join(a, 'new.txt'), 'mine\n'), /uncommitted changes/],
  ['a change inside the nested submodule', (a) => put(join(a, 'ilm', 'i.txt'), 'mine\n'), /agent\/ilm: uncommitted changes/],
  ['an unpushed commit', (a) => { put(join(a, 'a.txt'), 'mine\n'); git(a, 'commit', '-q', '-a', '-m', 'mine'); }, /commits on no remote branch/],
  ['an unpushed commit on another branch', (a) => { git(a, 'checkout', '-q', '-b', 'side'); put(join(a, 'a.txt'), 'mine\n'); git(a, 'commit', '-q', '-a', '-m', 'mine'); git(a, 'checkout', '-q', '--detach', 'origin/master'); }, /commits on no remote branch/],
  ['a stash', (a) => { put(join(a, 'a.txt'), 'mine\n'); git(a, 'stash', '-q'); }, /1 stash/],
  ['a linked worktree', (a) => git(a, 'worktree', 'add', '-q', '--detach', '../../linked'), /1 linked worktree/],
]) {
  test(`a person with ${what}: refused, and nothing changes`, () => {
    const work = world();
    make(join(work, 'agent'));
    const before = git(work, 'status', '--porcelain');
    const out = clean(work);
    assert.equal(out.status, 1, out.stdout);
    assert.match(out.stderr, says);
    assert.match(out.stderr, /nothing was changed/);
    assert.ok(existsSync(join(work, 'agent', '.git')) && existsSync(join(work, 'agent', 'ilm', '.git')));
    assert.equal(git(work, 'status', '--porcelain'), before);
  });
}

test('a person who forced the checkout over the submodule: only the pointer files go', () => {
  const work = world();
  git(work, 'checkout', '-q', '-f', 'fold');
  rmSync(join(work, 'agent', 'old.txt'));
  rmSync(join(work, 'agent', '.gitmodules'));
  assert.equal(toplevel(join(work, 'agent')), join(work, 'agent'));
  const out = clean(work);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(toplevel(join(work, 'agent', 'ilm')), work);
  assert.ok(existsSync(join(work, 'agent', 'built', 'x')));
});

test('... and one with an edit made since is refused', () => {
  const work = world();
  git(work, 'checkout', '-q', '-f', 'fold');
  put(join(work, 'agent', 'a.txt'), 'mine\n');
  assert.match(clean(work).stderr, /uncommitted changes/);
});

test('a runner: pointer files, repository, config and leftovers go; the next job can go back', () => {
  const work = world();
  git(work, 'checkout', '-q', '-f', '--detach', 'origin/fold');
  assert.ok(existsSync(join(work, 'agent', 'old.txt')), 'the control: checkout left the old file');
  const out = runner(work);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(git(work, 'status', '--porcelain', '--ignored'), '');
  assert.equal(toplevel(join(work, 'agent', 'ilm')), work);
  assert.ok(!existsSync(join(work, '.git', 'modules', 'agent')));
  assert.match(runner(work).stdout, /removed nothing/);
  // A branch cut before the fold, on the same runner.
  git(work, 'checkout', '-q', '-f', '--detach', 'origin/HEAD');
  git(work, 'submodule', '--quiet', 'update', '--init', '--force', '--recursive');
  assert.ok(existsSync(join(work, 'agent', 'ilm', 'i.txt')));
});

test('--ci-runner is refused outside Actions, and on a commit from before the fold', () => {
  const work = world();
  assert.match(clean(work, ['--ci-runner']).stderr, /only in a GitHub Actions workspace/);
  assert.match(runner(work).stderr, /predates the fold/);
  assert.ok(existsSync(join(work, 'agent', '.git')));
});

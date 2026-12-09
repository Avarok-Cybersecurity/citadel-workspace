/**
 * What the pre-push hook judges, in throwaway repositories with a real bare remote: only commits no
 * remote ref has. Negative controls are the tests themselves: the "old base" case is the push the
 * previous rule made (the release branch unknown to the remote), and it does judge the agent path.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pushedPaths, stagedPaths } from './changed-paths.mjs';
import { adoptScratchEnv, scratchGit } from './scratch-git.mjs';

// Every repository here is scratch: no outer -c, global config or credential helper reaches them (lib/scratch-git.mjs).
adoptScratchEnv(process.env);
const SCRATCH = realpathSync(mkdtempSync(join(tmpdir(), 'changed-paths-')));
process.on('exit', () => rmSync(SCRATCH, { recursive: true, force: true }));
const { git: run } = scratchGit(SCRATCH);

function commit(repo, path, text) {
  mkdirSync(dirname(join(repo, path)), { recursive: true });
  writeFileSync(join(repo, path), text);
  run(repo, 'add', path);
  run(repo, 'commit', '-q', '-m', path);
  return run(repo, 'rev-parse', 'HEAD');
}

/** origin: master, and release (master + an agent change), both pushed; `work` is a clone of it. */
function world(t) {
  const root = mkdtempSync(join(SCRATCH, 'world-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const origin = join(root, 'origin.git');
  const work = join(root, 'work');
  run(root, 'init', '-q', '--bare', '-b', 'master', origin);
  run(root, 'clone', '-q', origin, work);
  run(work, 'checkout', '-q', '-b', 'master');
  commit(work, 'README.md', 'one');
  run(work, 'push', '-q', '-u', 'origin', 'master');
  run(work, 'remote', 'set-head', 'origin', 'master');
  run(work, 'checkout', '-q', '-b', 'release');
  commit(work, 'citadel-internal-service/src/lib.rs', 'agent');
  run(work, 'push', '-q', 'origin', 'release');
  run(work, 'checkout', '-q', '-b', 'feat');
  return work;
}

const ZERO = '0'.repeat(40);
const newBranch = (work) => `refs/heads/feat ${run(work, 'rev-parse', 'HEAD')} refs/heads/feat ${ZERO}\n`;

test('a UI-only branch cut from a pushed release branch judges only its own paths', (t) => {
  const work = world(t);
  commit(work, 'citadel-workspaces/src/App.tsx', 'ui');
  assert.deepEqual(pushedPaths(work, '', 'origin', newBranch(work)).paths, ['citadel-workspaces/src/App.tsx']);
});

test('a new commit touching agent Rust on that branch is still judged', (t) => {
  const work = world(t);
  commit(work, 'citadel-workspaces/src/App.tsx', 'ui');
  commit(work, 'citadel-internal-service/src/kernel.rs', 'agent again');
  assert.deepEqual(pushedPaths(work, '', 'origin', newBranch(work)).paths.sort(),
    ['citadel-internal-service/src/kernel.rs', 'citadel-workspaces/src/App.tsx']);
});

test('with the release branch unknown to the remote (the old base), the agent path is judged again', (t) => {
  const work = world(t);
  commit(work, 'citadel-workspaces/src/App.tsx', 'ui');
  run(work, 'push', '-q', 'origin', '--delete', 'release');
  run(work, 'update-ref', '-d', 'refs/remotes/origin/release');
  assert.deepEqual(pushedPaths(work, '', 'origin', newBranch(work)).paths.sort(),
    ['citadel-internal-service/src/lib.rs', 'citadel-workspaces/src/App.tsx']);
});

test('an existing remote branch judges only what is past its remote head', (t) => {
  const work = world(t);
  commit(work, 'citadel-workspaces/src/App.tsx', 'ui');
  run(work, 'push', '-q', 'origin', 'feat');
  const remoteSha = run(work, 'rev-parse', 'HEAD');
  commit(work, 'citadel-workspaces/src/Other.tsx', 'more');
  const stdin = `refs/heads/feat ${run(work, 'rev-parse', 'HEAD')} refs/heads/feat ${remoteSha}\n`;
  assert.deepEqual(pushedPaths(work, '', 'origin', stdin).paths, ['citadel-workspaces/src/Other.tsx']);
});

test('pushing commits the remote already has judges nothing; a deletion judges nothing', (t) => {
  const work = world(t);
  assert.deepEqual(pushedPaths(work, '', 'origin', newBranch(work)).paths, []);
  assert.deepEqual(pushedPaths(work, '', 'origin', `(delete) ${ZERO} refs/heads/feat ${run(work, 'rev-parse', 'HEAD')}\n`).paths, []);
});

test('a branch with no remote ancestor falls back to the remote default and does not pass silently', (t) => {
  const work = world(t);
  run(work, 'checkout', '-q', '--orphan', 'lonely');
  run(work, 'rm', '-rq', '--cached', '.');
  commit(work, 'citadel-internal-service/src/lib.rs', 'unrelated');
  const stdin = `refs/heads/lonely ${run(work, 'rev-parse', 'HEAD')} refs/heads/lonely ${ZERO}\n`;
  assert.throws(() => pushedPaths(work, '', 'origin', stdin), /merge-base/);
});

test('a push to the remote\'s URL (git passes the URL as $1) judges what the push by name judges', (t) => {
  const work = world(t);
  commit(work, 'citadel-workspaces/src/App.tsx', 'ui');
  const url = run(work, 'remote', 'get-url', 'origin');
  assert.deepEqual(pushedPaths(work, '', url, newBranch(work)).paths, ['citadel-workspaces/src/App.tsx']);
});

test('a remote without a recorded default branch compares a new branch with origin\'s', (t) => {
  const work = world(t);
  run(work, 'remote', 'add', 'mirror', run(work, 'remote', 'get-url', 'origin'));
  commit(work, 'citadel-workspaces/src/App.tsx', 'ui');
  // mirror has no fetched refs and no HEAD: every commit is new to it, so the base is the merge base with origin's default
  assert.deepEqual(pushedPaths(work, '', 'mirror', newBranch(work)).paths.sort(),
    ['citadel-internal-service/src/lib.rs', 'citadel-workspaces/src/App.tsx']);
});

/** A parent with the agent as a real submodule, pushed; then an agent commit touching `inner` and the pointer bump. */
function pointerBump(t, inner) {
  const root = mkdtempSync(join(SCRATCH, 'sub-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const agent = join(root, 'agent');
  run(root, 'init', '-q', '-b', 'master', agent);
  commit(agent, 'typescript-client/src/index.ts', 'one');
  commit(agent, 'citadel-internal-service/src/lib.rs', 'one');
  const origin = join(root, 'origin.git');
  const work = join(root, 'work');
  run(root, 'init', '-q', '--bare', '-b', 'master', origin);
  run(root, 'clone', '-q', origin, work);
  run(work, 'checkout', '-q', '-b', 'master');
  run(work, 'submodule', 'add', '-q', agent, 'citadel-internal-service');
  run(work, 'commit', '-q', '-m', 'agent');
  run(work, 'push', '-q', '-u', 'origin', 'master');
  run(work, 'remote', 'set-head', 'origin', 'master');
  run(work, 'checkout', '-q', '-b', 'feat');
  commit(join(work, 'citadel-internal-service'), inner, 'two');
  run(work, 'add', 'citadel-internal-service');
  return work;
}

test('a pointer bump is judged by the files it changed inside the submodule, pointer kept', (t) => {
  const work = pointerBump(t, 'typescript-client/src/index.ts');
  assert.deepEqual(stagedPaths(work, '').sort(), ['citadel-internal-service', 'citadel-internal-service/typescript-client/src/index.ts']);
  run(work, 'commit', '-q', '-m', 'bump');
  assert.deepEqual(pushedPaths(work, '', 'origin', newBranch(work)).paths.sort(),
    ['citadel-internal-service', 'citadel-internal-service/typescript-client/src/index.ts']);
});

test('a pointer bump that changed only agent Rust names only that file inside it', (t) => {
  const work = pointerBump(t, 'citadel-internal-service/src/lib.rs');
  run(work, 'commit', '-q', '-m', 'bump');
  assert.deepEqual(pushedPaths(work, '', 'origin', newBranch(work)).paths.sort(),
    ['citadel-internal-service', 'citadel-internal-service/citadel-internal-service/src/lib.rs']);
});

test('inside a hook, which exports the parent\'s GIT_DIR, a pointer bump is still read from the submodule', (t) => {
  const work = pointerBump(t, 'typescript-client/src/index.ts');
  run(work, 'commit', '-q', '-m', 'bump');
  const saved = process.env.GIT_DIR;
  process.env.GIT_DIR = join(work, '.git');
  t.after(() => (saved === undefined ? delete process.env.GIT_DIR : (process.env.GIT_DIR = saved)));
  assert.deepEqual(pushedPaths(work, '', 'origin', newBranch(work)).paths.sort(),
    ['citadel-internal-service', 'citadel-internal-service/typescript-client/src/index.ts']);
});

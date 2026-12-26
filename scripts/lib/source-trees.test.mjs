/** lib/source-trees.mjs over a real repository: one byte anywhere under a named path moves its id. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { adoptScratchEnv, scratchGit } from './scratch-git.mjs';
import { listedPaths, sourceTreeIds } from './source-trees.mjs';

adoptScratchEnv(process.env);
const SCRATCH = realpathSync(mkdtempSync(join(tmpdir(), 'trees-')));
process.on('exit', () => rmSync(SCRATCH, { recursive: true, force: true }));
const { git } = scratchGit(SCRATCH);
const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const PATHS = ['.', 'client/src', 'ilm', 'Cargo.toml', '../sdk/io'];

function repo() {
  const root = mkdtempSync(join(SCRATCH, 'r-'));
  git(root, 'init', '-q');
  put(join(root, '.gitignore'), 'built\n');
  put(join(root, 'agent', 'client', 'src', 'lib.rs'), 'a\n');
  put(join(root, 'agent', 'ilm', 'src', 'lib.rs'), 'i\n');
  put(join(root, 'agent', 'Cargo.toml'), 'c\n');
  put(join(root, 'sdk', 'io', 'lib.rs'), 's\n');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'one');
  return root;
}
const ids = (root, unshipped = []) => sourceTreeIds(root, 'agent', PATHS, unshipped);

test('a clean checkout has the ids HEAD records', () => {
  const root = repo();
  assert.deepEqual(ids(root), PATHS.map((p) => git(join(root, 'agent'), 'rev-parse', `HEAD:./${p}`)));
});

test('one byte changed in a nested source moves its own id and the area\'s, staged or not', () => {
  const root = repo();
  const [area, client, ilm, manifest, sdk] = ids(root);
  put(join(root, 'agent', 'ilm', 'src', 'lib.rs'), 'j\n');
  const edited = ids(root);
  assert.notEqual(edited[0], area);
  assert.equal(edited[1], client);
  assert.notEqual(edited[2], ilm);
  assert.equal(edited[3], manifest);
  assert.equal(edited[4], sdk);
  assert.equal(git(root, 'diff', '--cached', '--name-only'), '', 'the real index is untouched');
  git(root, 'add', '.');
  assert.deepEqual(ids(root), edited);
});

test('an edit in the index\'s own second, keeping size and time, still moves the id', () => {
  // Racy git, made certain: the stat cache matches the edited file in everything git compares,
  // so only the rule "an entry as new as its index is checked by content" can see the edit.
  const root = repo();
  git(root, 'config', 'core.trustctime', 'false');
  const file = join(root, 'agent', 'ilm', 'src', 'lib.rs');
  const second = Math.floor(Date.now() / 1000) - 5;
  utimesSync(file, second, second);
  git(root, 'update-index', '--refresh');
  const before = ids(root);
  put(file, 'j\n');
  utimesSync(file, second, second);
  utimesSync(git(root, 'rev-parse', '--path-format=absolute', '--git-path', 'index'), second, second);
  assert.notEqual(ids(root)[2], before[2]);
});

test('an added source counts, an ignored build output does not', () => {
  const root = repo();
  const before = ids(root);
  put(join(root, 'agent', 'client', 'built'), 'x');
  assert.deepEqual(ids(root), before);
  put(join(root, 'agent', 'client', 'src', 'new.rs'), 'x');
  assert.notEqual(ids(root)[1], before[1]);
});

test('a path that holds nothing throws rather than matching', () => {
  assert.throws(() => sourceTreeIds(repo(), 'agent', ['gone'], []), /agent\/gone holds no source/);
});

test('one byte in a folder beside the area moves that id and no other', () => {
  const root = repo();
  const before = ids(root);
  put(join(root, 'sdk', 'io', 'lib.rs'), 't\n');
  const edited = ids(root);
  assert.deepEqual(edited.slice(0, 4), before.slice(0, 4));
  assert.notEqual(edited[4], before[4]);
});

test('a list with nothing but comments is refused', () => {
  const root = repo();
  put(join(root, 'list.txt'), '# nothing\n\n');
  assert.throws(() => listedPaths(join(root, 'list.txt')), /names nothing/);
  put(join(root, 'list.txt'), '# a\nx\n ../y \n');
  assert.deepEqual(listedPaths(join(root, 'list.txt')), ['x', '../y']);
});

test('what reaches no binary is left out before anything is hashed: a change there moves no id', () => {
  const root = repo();
  put(join(root, 'agent', 'ilm', 'tests', 'it.rs'), 't\n');
  put(join(root, 'sdk', 'io', 'tests', 'browser', 'run.mjs'), 'r\n');
  const unshipped = ['agent/ilm/tests', ':(glob)sdk/*/tests/**'];
  const before = ids(root, unshipped);
  put(join(root, 'agent', 'ilm', 'tests', 'it.rs'), 'changed\n');
  put(join(root, 'sdk', 'io', 'tests', 'browser', 'run.mjs'), 'changed\n');
  put(join(root, 'sdk', 'io', 'tests', 'new.rs'), 'new\n');
  assert.deepEqual(ids(root, unshipped), before);
  // The same edits are a change to every tree that holds them once nothing is left out.
  const whole = ids(root);
  assert.notEqual(whole[0], before[0]);
  assert.notEqual(whole[2], before[2]);
  assert.notEqual(whole[4], before[4]);
});

test('a source beside what is left out still moves its id', () => {
  const root = repo();
  put(join(root, 'agent', 'ilm', 'tests', 'it.rs'), 't\n');
  const unshipped = ['agent/ilm/tests'];
  const before = ids(root, unshipped);
  put(join(root, 'agent', 'ilm', 'src', 'lib.rs'), 'changed\n');
  const after = ids(root, unshipped);
  assert.notEqual(after[2], before[2]);
  assert.notEqual(after[0], before[0]);
  assert.equal(git(root, 'status', '--porcelain', '--', 'agent/ilm/tests'), '?? agent/ilm/tests/', 'nothing is removed from the checkout or its index');
});

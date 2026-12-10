/** The export against real repositories: a parent with a folder, and the upstream it came from. */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { adoptScratchEnv, scratchGit } from './scratch-git.mjs';
import { agreedBase, changeSince, exportBranch } from './export-io.mjs';

adoptScratchEnv(process.env);
const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function put(root, file, text) {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

/** upstream (bare) <- clone; parent holds the same tree under sdk/. */
function fixture(manifest = '[package]\nname = "x"\n') {
  const base = mkdtempSync(join(tmpdir(), 'monorepo-export-'));
  made.push(base);
  const { git } = scratchGit(base);
  const at = (d) => join(base, d);
  const commit = (d, msg) => { git(at(d), 'add', '-A'); git(at(d), 'commit', '-q', '-m', msg); return git(at(d), 'rev-parse', 'HEAD'); };
  git(base, 'init', '-q', '--bare', '-b', 'master', 'upstream.git');
  git(base, 'clone', '-q', 'upstream.git', 'clone');
  git(at('clone'), 'checkout', '-q', '-B', 'master');
  for (const [file, text] of [['src/a.rs', 'one\n'], ['Cargo.toml', '[package]\nname = "x"\n']]) put(at('clone'), file, text);
  const upstream = commit('clone', 'start');
  git(at('clone'), 'push', '-q', 'origin', 'master');
  git(base, 'init', '-q', '-b', 'master', 'parent');
  for (const [file, text] of [['sdk/src/a.rs', 'one\n'], ['sdk/Cargo.toml', manifest], ['private/notes', 'ours\n']]) put(at('parent'), file, text);
  const parent = commit('parent', 'fold sdk');
  const treeOf = (commit) => git(at('clone'), 'rev-parse', `${commit}^{tree}`);
  const entry = { folder: 'sdk', repo: 'Org/Sdk', branch: 'master', base: { parent, upstream, tree: treeOf(upstream) } };
  return { git, at, commit, entry, treeOf, run: (over = {}) => exportBranch({ root: at('parent'), clone: at('clone'), entry, parentRepo: 'Org/parent', name: 'export/1', ...over }) };
}

test('the branch holds the folder exactly, on the upstream tip, and nothing is pushed', () => {
  const f = fixture();
  put(f.at('parent'), 'sdk/src/b.rs', 'two\n');
  put(f.at('parent'), 'private/notes', 'changed\n');
  const head = f.commit('parent', 'feat: b (#7)');
  const before = f.git(f.at('upstream.git'), 'for-each-ref');
  const { commit } = f.run();
  assert.equal(f.git(f.at('clone'), 'rev-parse', `${commit}^{tree}`), f.git(f.at('parent'), 'rev-parse', `${head}:sdk`));
  assert.equal(f.git(f.at('clone'), 'rev-parse', 'export/1^'), f.entry.base.upstream);
  assert.match(f.git(f.at('clone'), 'log', '-1', '--format=%B', 'export/1'), /feat: b \(Org\/parent#7\)/);
  assert.equal(f.git(f.at('upstream.git'), 'for-each-ref'), before);
  assert.equal(f.git(f.at('clone'), 'status', '--porcelain'), '');
});

test('a commit upstream that was never imported stops the export', () => {
  const f = fixture();
  put(f.at('clone'), 'src/contributed.rs', 'theirs\n');
  f.commit('clone', 'a contribution');
  f.git(f.at('clone'), 'push', '-q', 'origin', 'master');
  put(f.at('parent'), 'sdk/src/b.rs', 'two\n');
  f.commit('parent', 'feat: b');
  assert.throws(() => f.run(), /1 commit.*not imported/s);
});

test('a recorded base whose two trees differ is refused', () => {
  const f = fixture();
  put(f.at('parent'), 'sdk/src/b.rs', 'two\n');
  const parent = f.commit('parent', 'feat: b');
  put(f.at('parent'), 'sdk/src/c.rs', 'three\n');
  f.commit('parent', 'feat: c');
  assert.throws(() => f.run({ entry: { ...f.entry, base: { ...f.entry.base, parent } } }), /different trees/);
});

test('an uncommitted change in the folder is refused: it would be left out', () => {
  const f = fixture();
  put(f.at('parent'), 'sdk/src/b.rs', 'two\n');
  f.commit('parent', 'feat: b');
  put(f.at('parent'), 'sdk/src/late.rs', 'x\n');
  assert.throws(() => f.run(), /uncommitted/);
});

test('nothing changed, or a branch that exists, is refused', () => {
  const f = fixture();
  assert.throws(() => f.run(), /no commit touched/);
  put(f.at('parent'), 'sdk/src/b.rs', 'two\n');
  f.commit('parent', 'feat: b');
  f.run();
  assert.throws(() => f.run(), /export\/1.*exists/);
});

test('a path out of the folder is dropped on the way out, at the base too', () => {
  const manifest = '[package]\nname = "x"\n[dependencies]\nio = { path = "../io", version = "1" }\n';
  const f = fixture(manifest);
  put(f.at('clone'), 'Cargo.toml', manifest.replace('path = "../io", ', ''));
  const upstream = f.commit('clone', 'by version');
  f.git(f.at('clone'), 'push', '-q', 'origin', 'master');
  put(f.at('parent'), 'sdk/src/b.rs', 'two\n');
  f.commit('parent', 'feat: b');
  f.run({ entry: { ...f.entry, base: { ...f.entry.base, upstream, tree: f.treeOf(upstream) } } });
  assert.match(f.git(f.at('clone'), 'show', 'export/1:Cargo.toml'), /io = \{ version = "1" \}/);
  assert.equal(f.git(f.at('clone'), 'diff', '--name-only', upstream, 'export/1'), 'src/b.rs');
});

test('the report covers the folder alone', () => {
  const f = fixture();
  put(f.at('parent'), 'sdk/src/b.rs', 'two\n');
  put(f.at('parent'), 'private/more', 'x\n');
  f.commit('parent', 'feat: b');
  assert.deepEqual(changeSince(f.at('parent'), f.entry).rows, [{ path: 'src/b.rs', lines: 1 }]);
});

test('a folder missing at the base or now is an error, never "no change"', () => {
  const f = fixture();
  assert.throws(() => changeSince(f.at('parent'), { ...f.entry, folder: 'sdkk' }), /no folder sdkk/);
});

test('a new base is recorded only for two commits with the same tree', () => {
  const f = fixture();
  const at = { root: f.at('parent'), clone: f.at('clone'), entry: f.entry };
  assert.throws(() => agreedBase({ ...at, parent: f.entry.base.parent, upstream: f.entry.base.parent }), /not a commit/);
  assert.deepEqual(agreedBase({ ...at, ...f.entry.base }), f.entry.base);
});

/** The fold as a squash merge leaves it: no commit here holds the recorded tree. */
function squashed() {
  const f = fixture();
  f.git(f.at('parent'), 'fetch', '-q', f.at('clone'), f.entry.base.upstream);
  put(f.at('parent'), 'sdk/src/a.rs', 'edited beside the fold\n');
  f.git(f.at('parent'), 'add', '-A');
  f.git(f.at('parent'), 'commit', '-q', '--amend', '-m', 'fold sdk (#8)');
  return { ...f, entry: { ...f.entry, base: { ...f.entry.base, parent: null } } };
}

test('a fold squashed with an edit: the edit is reported and exported, against the recorded tree', () => {
  const f = squashed();
  const { rows, commits } = changeSince(f.at('parent'), f.entry);
  assert.deepEqual(rows, [{ path: 'src/a.rs', lines: 2 }]);
  assert.deepEqual(commits.map((c) => c.subject), ['fold sdk (#8)']);
  f.run({ entry: f.entry });
  assert.equal(f.git(f.at('clone'), 'diff', '--name-only', f.entry.base.upstream, 'export/1'), 'src/a.rs');
});

test('a clone without the folded tree is told how to fetch it', () => {
  const f = squashed();
  const missing = { ...f.entry, base: { ...f.entry.base, tree: 'f'.repeat(40) } };
  assert.throws(() => changeSince(f.at('parent'), missing), /git fetch https:\/\/github\.com\/Org\/Sdk/);
});

test('a recorded tree that is not the recorded commit\'s is refused', () => {
  const f = squashed();
  const wrong = f.git(f.at('parent'), 'rev-parse', 'HEAD:sdk');
  put(f.at('parent'), 'sdk/src/b.rs', 'two\n');
  f.commit('parent', 'feat: b');
  assert.throws(() => f.run({ entry: { ...f.entry, base: { ...f.entry.base, tree: wrong } } }), /recorded tree/);
});

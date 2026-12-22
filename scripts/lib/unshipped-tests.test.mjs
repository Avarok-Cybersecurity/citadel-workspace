/**
 * A crate's tests/ folder and the agent's inputs, asked of real git in a throwaway repository the
 * way the release check asks (a diff with inNoAgent) and the way the WASM stamps ask (tree ids
 * with notInABinary): one definition, two readers, the same answer from both.
 *
 * A test-only file under an SDK crate's tests/ folder once asked for an agent release and moved
 * both WASM stamps, with nothing new in any binary.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { cratesWithOwnTests, inNoAgent, notInABinary } from './in-no-agent.mjs';
import { ROOT } from './remap-paths.mjs';
import { adoptScratchEnv, scratchGit } from './scratch-git.mjs';
import { sourceTreeIds } from './source-trees.mjs';

adoptScratchEnv(process.env);
const SCRATCH = realpathSync(mkdtempSync(join(tmpdir(), 'unshipped-tests-')));
process.on('exit', () => rmSync(SCRATCH, { recursive: true, force: true }));
const { git } = scratchGit(SCRATCH);

const USER = 'citadel-protocol/citadel_user';
const AGENT = 'citadel-internal-service/agent';
/** What the release check diffs and the stamps hash, in this repository: both crates, whole. */
const INPUTS = [USER, AGENT];

function repo(files) {
  const root = mkdtempSync(join(SCRATCH, 'r-'));
  git(root, 'init', '-q', '-b', 'master');
  for (const [path, text] of Object.entries({
    [`${USER}/Cargo.toml`]: '[package]\nname = "citadel_user"\n',
    [`${USER}/src/lib.rs`]: 'pub fn f() {}\n',
    [`${USER}/build.rs`]: 'fn main() {}\n',
    [`${USER}/tests/browser/run.mjs`]: 'run\n',
    [`${USER}/tests/primary.rs`]: '#[test] fn t() {}\n',
    [`${AGENT}/Cargo.toml`]: '[package]\nname = "agent"\n',
    [`${AGENT}/src/main.rs`]: 'fn main() {}\n',
    ...files,
  })) write(root, path, text);
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'released');
  return root;
}
function write(root, path, text) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

/** Whether editing `path` is a change to the agent, by each reader; they must agree. */
function movesTheAgent(root, path) {
  const stamp = () => sourceTreeIds(root, '.', INPUTS, notInABinary(root)).join(' ');
  const before = stamp();
  write(root, path, `edited ${path}\n`);
  const stamped = stamp() !== before;
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', `edit ${path}`);
  const released = git(root, 'diff', '--name-only', 'HEAD~1', 'HEAD', '--', ...INPUTS, ...inNoAgent(root)) !== '';
  assert.equal(stamped, released, `${path}: the stamp and the release check are asked the same thing`);
  return released;
}

test('a change only under a crate\'s tests/ folder is no change to the agent', () => {
  const root = repo({});
  assert.equal(movesTheAgent(root, `${USER}/tests/browser/run.mjs`), false);
  assert.equal(movesTheAgent(root, `${USER}/tests/primary.rs`), false);
  assert.equal(movesTheAgent(root, `${USER}/tests/a_new_test.rs`), false);
});

test('a change to what a binary is built from still is: src/, build.rs, the manifest', () => {
  const root = repo({});
  assert.equal(movesTheAgent(root, `${USER}/src/lib.rs`), true);
  assert.equal(movesTheAgent(root, `${USER}/build.rs`), true);
  assert.equal(movesTheAgent(root, `${USER}/Cargo.toml`), true);
  assert.equal(movesTheAgent(root, `${USER}/src/tests/mod.rs`), true);
});

test('a file under tests/ that code outside it names stays an input, and its neighbours do not', () => {
  const root = repo({
    [`${USER}/src/slot.rs`]: 'const F: &[u8] = include_bytes!("../tests/fixtures/record.bin");\n',
    [`${USER}/tests/fixtures/record.bin`]: 'bytes\n',
    // Named from another crate, by the crate's name.
    [`${AGENT}/src/plan.rs`]: 'const C: &str = include_str!("../../../citadel-protocol/citadel_user/tests/contracts/a.json");\n',
    [`${USER}/tests/contracts/a.json`]: '{}\n',
  });
  assert.equal(movesTheAgent(root, `${USER}/tests/fixtures/record.bin`), true);
  assert.equal(movesTheAgent(root, `${USER}/tests/contracts/a.json`), true);
  assert.equal(movesTheAgent(root, `${USER}/tests/browser/run.mjs`), false);
  assert.equal(movesTheAgent(root, `${USER}/tests/primary.rs`), false);
});

test('a name only a comment mentions, or only another test names, keeps nothing', () => {
  const root = repo({
    [`${AGENT}/src/notes.rs`]: '//! See "citadel_user/tests/primary.rs" for the other half.\nfn f() {} // "../tests/browser/run.mjs"\n',
    [`${USER}/tests/other.rs`]: '#[path = "../tests/browser/helper.rs"]\nmod helper;\n',
  });
  assert.equal(movesTheAgent(root, `${USER}/tests/primary.rs`), false);
  assert.equal(movesTheAgent(root, `${USER}/tests/browser/run.mjs`), false);
});

test('a name built at run time keeps the whole folder', () => {
  const root = repo({ [`${USER}/src/load.rs`]: 'fn f(n: &str) -> String { format!("{}/tests/{n}.cbor", env!("CARGO_MANIFEST_DIR")) }\n' });
  assert.equal(movesTheAgent(root, `${USER}/tests/primary.rs`), true);
});

test('a tests/ folder with a package inside is not left out', () => {
  const root = repo({
    [`${AGENT}/tests/common/Cargo.toml`]: '[package]\nname = "common"\n',
    [`${AGENT}/tests/common/src/lib.rs`]: 'pub fn f() {}\n',
    [`${AGENT}/tests/it.rs`]: '#[test] fn t() {}\n',
  });
  assert.deepEqual(cratesWithOwnTests(root), [USER]);
  assert.equal(movesTheAgent(root, `${AGENT}/tests/common/src/lib.rs`), true);
  assert.equal(movesTheAgent(root, `${AGENT}/tests/it.rs`), true);
});

test('in this checkout, the file that asked for a release is left out and the SDK\'s sources are not', () => {
  const left = notInABinary(ROOT);
  const leftOut = (path) => left.some((spec) => !spec.startsWith(':(') && (path === spec || path.startsWith(`${spec}/`)));
  assert.ok(leftOut('citadel-protocol/citadel_user/tests/browser/run.mjs'));
  assert.ok(!leftOut('citadel-protocol/citadel_user/src/lib.rs'));
  assert.ok(!leftOut('citadel-protocol/citadel_user/build.rs'));
  assert.ok(!leftOut('citadel-protocol/citadel_user/Cargo.toml'));
  // Named by include_bytes! in the crate's src/, so still an input.
  assert.ok(!leftOut('citadel-protocol/citadel_user/tests/fixtures/cnac-before-signing-key.bin'));
});

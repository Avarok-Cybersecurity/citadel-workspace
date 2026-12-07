import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lockChanges, repinManifest } from './sdk-pin.mjs';

const NEW = 'c9f12267132a6247475b45254fbb92ffca4758f7';
const SDK = 'https://github.com/Avarok-Cybersecurity/Citadel-Protocol';

test('every SDK pin moves, at the length it was written, and nothing else does', () => {
  const text = [
    `citadel_sdk = { git = "${SDK}", rev = "8e94afde" }`,
    `citadel_io = { git = "${SDK}", default-features = false, rev = "8e94afde1234" }`,
    'cdoc-crdt = { git = "https://github.com/Avarok-Cybersecurity/citadel-docs", rev = "5f514c5605db871bc0ba693f97606eb6defef659" }',
    `#citadel_sdk = { git = "${SDK}", rev = "8e94afde" }`,
  ].join('\n');
  const { text: out, changed } = repinManifest(text, NEW);
  assert.equal(changed, 2);
  const lines = out.split('\n');
  assert.match(lines[0], /rev = "c9f12267"/);
  assert.match(lines[1], /rev = "c9f12267132a"/);
  assert.match(lines[2], /rev = "5f514c56/);
  assert.match(lines[3], /rev = "8e94afde"/);
});

test('an SDK pin without a rev, or one too short, is refused rather than guessed', () => {
  assert.throws(() => repinManifest(`x = { git = "${SDK}", branch = "master" }`, NEW), /no rev/);
  assert.throws(() => repinManifest(`x = { git = "${SDK}", rev = "8e94" }`, NEW), /too short/);
  assert.throws(() => repinManifest('', 'c9f12267'), /40 lowercase hex/);
});

const pkg = (name, version, source = '', deps = []) => [
  '[[package]]', `name = "${name}"`, `version = "${version}"`,
  ...(source ? [`source = "${source}"`] : []),
  ...(deps.length ? ['dependencies = [', ...deps.map((d) => ` "${d}",`), ']'] : []), '',
].join('\n');
const git = (rev) => `git+${SDK}?rev=${rev.slice(0, 8)}#${rev}`;
const crates = 'registry+https://github.com/rust-lang/crates.io-index';

test('an SDK refresh that moves only SDK lines and adds what the SDK needs is clean', () => {
  const before = pkg('app', '0.1.0', '', ['citadel_sdk']) + pkg('citadel_sdk', '0.14.0', git('8e94afde'.padEnd(40, '0'))) + pkg('old-dep', '1.0.0', crates);
  const after = pkg('app', '0.1.0', '', ['citadel_sdk']) + pkg('citadel_sdk', '0.14.0', git(NEW), ['new-dep']) + pkg('new-dep', '2.0.0', crates);
  assert.deepEqual(lockChanges(before, after), { moved: [], added: [`new-dep 2.0.0 ${crates}`], dropped: [`old-dep 1.0.0 ${crates}`] });
});

test('a crate from elsewhere moving to another version, or rewritten, is reported with where it went', () => {
  const before = pkg('tokio', '1.40.0', crates) + pkg('hyper', '1.0.0', crates, ['tokio']) + pkg('app', '0.1.0', '', ['tokio']);
  const after = pkg('tokio', '1.41.0', crates) + pkg('hyper', '1.0.0', crates, ['tokio', 'serde']) + pkg('app', '0.1.0', '', ['tokio', 'kem']) + pkg('kem', '0.1.0');
  const { moved, added } = lockChanges(before, after);
  assert.deepEqual(moved, [`tokio 1.40.0 ${crates} moved to tokio 1.41.0 ${crates}`, `hyper 1.0.0 ${crates} changed its dependencies or checksum`]);
  assert.deepEqual(added, ['kem 0.1.0 '], 'a crate of the stack itself, gaining a dependency, is no SDK-refresh error');
});

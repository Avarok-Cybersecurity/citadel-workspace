import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditWorkspace, expectedSource, patchEntries } from './cargo-patches.mjs';

const QUINN = '{ git = "https://github.com/Avarok-Cybersecurity/quinn", rev = "5413bbaa" }';
const WT = '{ git = "https://github.com/Avarok-Cybersecurity/wtransport", rev = "07c803a0" }';
const root = `[workspace]\n\n[patch.crates-io]\nquinn-proto = ${QUINN}\n# why\nwtransport = ${WT}\n`;
const rootPatches = patchEntries(root, '.');

const pkg = (name, source) => `\n[[package]]\nname = "${name}"\nversion = "0.1.0"\n${source ? `source = "${source}"\n` : ''}`;
const lock = (...p) => `version = 4\n${p.join('')}`;
const patched = (spec) => `${expectedSource(spec)}0123456789abcdef`;
const REGISTRY = 'registry+https://github.com/rust-lang/crates.io-index';

const workspace = (manifestText, lockText) => ({
  manifestPath: 'w/Cargo.toml', manifestText, manifestRoot: 'w', lockPath: 'w/Cargo.lock', lockText, lockIsTheRoots: false,
});

test('the patch table is read, comments and other tables ignored', () => {
  assert.deepEqual([...rootPatches.keys()], ['quinn-proto', 'wtransport']);
  assert.equal(patchEntries('[dependencies]\nwtransport = { git = "x" }\n', '.').size, 0);
});

test('a workspace with the same patches and a relocked lock passes, and says what it checked', () => {
  const lk = lock(pkg('quinn-proto', patched(QUINN)), pkg('wtransport', patched(WT)), pkg('serde', REGISTRY));
  assert.deepEqual(auditWorkspace(rootPatches, workspace(root, lk)), { problems: [], checked: 2 });
});

// Negative control: the shape #412 first had. The Docker root and the tenant worker carried the
// quinn patch and not the wtransport one, so the server image linked the unfixed wtransport.
test('a workspace carrying the quinn patch but not the wtransport one is refused', () => {
  const manifest = `[patch.crates-io]\nquinn-proto = ${QUINN}\n`;
  const lk = lock(pkg('quinn-proto', patched(QUINN)), pkg('wtransport', REGISTRY));
  const { problems } = auditWorkspace(rootPatches, workspace(manifest, lk));
  assert.equal(problems.length, 2);
  assert.match(problems[0], /resolves wtransport .* no \[patch\.crates-io\] entry/);
  assert.match(problems[1], /w\/Cargo.lock: resolves wtransport from "registry/);
});

test('a patch at another revision is refused', () => {
  const manifest = root.replace('07c803a0', 'deadbeef');
  const lk = lock(pkg('quinn-proto', patched(QUINN)), pkg('wtransport', patched(WT)));
  assert.match(auditWorkspace(rootPatches, workspace(manifest, lk)).problems[0], /patches wtransport as .*deadbeef/);
});

test('a manifest patched but never relocked is refused', () => {
  const lk = lock(pkg('quinn-proto', patched(QUINN)), pkg('wtransport', REGISTRY));
  assert.match(auditWorkspace(rootPatches, workspace(root, lk)).problems[0], /resolves wtransport from "registry/);
});

test('a workspace that does not resolve a patched crate needs no patch for it', () => {
  const lk = lock(pkg('serde', REGISTRY));
  assert.deepEqual(auditWorkspace(rootPatches, workspace('[workspace]\n', lk)), { problems: [], checked: 0 });
});

const IO = patchEntries('[patch.crates-io]\ncitadel_io = { path = "./sdk/citadel_io" }\n', '.');

test('a folder patch is compared by the folder it names, not by how it is spelled', () => {
  const lk = lock(pkg('citadel_io', ''));
  const image = { ...workspace('[patch.crates-io]\ncitadel_io = { path = "../sdk/citadel_io" }\n', lk), lockIsTheRoots: true };
  assert.deepEqual(auditWorkspace(IO, image), { problems: [], checked: 1 });
});

test('a crate that is a folder here may not come from crates.io, and cargo would not say so', () => {
  const { problems } = auditWorkspace(IO, workspace('[workspace]\n', lock(pkg('citadel_io', REGISTRY))));
  assert.equal(problems.length, 2);
  assert.match(problems[1], /resolves citadel_io from "registry/);
});

test('a workspace that already takes the folder needs no patch, but the image, whose lock is the root\'s, does', () => {
  const ws = workspace('[workspace]\n', lock(pkg('citadel_io', '')));
  assert.deepEqual(auditWorkspace(IO, ws).problems, []);
  assert.match(auditWorkspace(IO, { ...ws, lockIsTheRoots: true }).problems[0], /no \[patch\.crates-io\] entry/);
});

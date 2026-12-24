// node --test ci/vpn-build-flag.test.mjs (from citadel-protocol/). Real inputs only: cargo's own
// output formats, and byte buffers shaped like the binaries the scan reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  VPN_MARKER_PREFIX,
  crateNames,
  declarationProblems,
  expandCommand,
  expectFromFeatures,
  graphProblems,
  legPlan,
  manifestProblems,
  scanProblems,
  treeArgs,
} from './vpn-build-flag-core.mjs';

const VPN_CRATES = ['citadel_vpn', 'tun-rs'];
const ws = (over = {}) => ({ dir: '.', target: 'all', declares: [], vpnOnly: [], requireWhenOn: ['citadel_vpn'], forbidAlways: [], ...over });
const metadata = (members) => ({
  workspace_members: members.map((m) => `path+file:///w/${m.name}#0.1.0`),
  packages: members.map((m) => ({ name: m.name, id: `path+file:///w/${m.name}#0.1.0`, features: m.features ?? {} })),
});
const TREE = ['citadel_sdk v0.15.1 (/w/citadel_sdk)', 'bytes v1.9.0', 'citadel_proto v0.15.1 (/w/citadel_proto) (*)', ''].join('\n');
const ELF = [0x7f, 0x45, 0x4c, 0x46, 0, 0, 0, 0];
const elfWith = (text) => Buffer.concat([Buffer.from(ELF), Buffer.from(`\0${text}\0`)]);

test('a manifest names every field, and nothing the flag cannot mean', () => {
  assert.deepEqual(manifestProblems({ root: '..', vpnCrates: VPN_CRATES, workspaces: [ws()] }), []);
  assert.match(manifestProblems({ root: '..', workspaces: [ws()] }, { needsCrates: true }).join(), /vpnCrates/);
  assert.match(manifestProblems({ root: '..', workspaces: [ws({ target: undefined })] }).join(), /target/);
  assert.match(manifestProblems({ root: '..', workspaces: [] }).join(), /no workspace/);
});

test('crate names come from `cargo tree --prefix none --format {p}`, repeats included', () => {
  assert.deepEqual([...crateNames(TREE)].sort(), ['bytes', 'citadel_proto', 'citadel_sdk']);
});

test('the declared list must be what Cargo.toml declares, in both directions', () => {
  const md = metadata([{ name: 'citadel_proto', features: { vpn: [] } }, { name: 'citadel_sdk' }]);
  assert.deepEqual(declarationProblems(ws({ declares: ['citadel_proto'] }), md), []);
  assert.match(declarationProblems(ws(), md).join(), /citadel_proto declares `vpn`.*not in its `declares`/);
  assert.match(declarationProblems(ws({ declares: ['citadel_proto', 'citadel_sdk'] }), md).join(), /citadel_sdk.*declares no `vpn`/);
  assert.match(declarationProblems(ws({ declares: ['citadel_proto'], vpnOnly: ['gone'] }), md).join(), /gone.*not a member/);
});

test('with the feature off, no VPN crate is in the graph', () => {
  assert.deepEqual(graphProblems({ state: 'off', names: crateNames(TREE), ws: ws(), vpnCrates: VPN_CRATES }), []);
  const leaked = graphProblems({ state: 'off', names: crateNames(`${TREE}tun-rs v2.8.21\n`), ws: ws(), vpnCrates: VPN_CRATES });
  assert.match(leaked.join(), /tun-rs is in the graph with `vpn` off/);
});

test('with the feature on, each required crate is there and no forbidden one', () => {
  const on = crateNames(`${TREE}citadel_vpn v0.15.1 (/w/citadel_vpn)\n`);
  assert.deepEqual(graphProblems({ state: 'on', names: on, ws: ws(), vpnCrates: VPN_CRATES }), []);
  assert.match(graphProblems({ state: 'on', names: crateNames(TREE), ws: ws(), vpnCrates: VPN_CRATES }).join(), /citadel_vpn is not in the graph with `vpn` on/);
  const wasm = ws({ target: 'wasm32-unknown-unknown', forbidAlways: ['tun-rs'] });
  assert.match(graphProblems({ state: 'on', names: crateNames(`${TREE}citadel_vpn v0\ntun-rs v2\n`), ws: wasm, vpnCrates: VPN_CRATES }).join(), /tun-rs.*even with `vpn` on/);
});

test('both trees leave out the VPN-only members; the on tree turns each declarer on', () => {
  const w = ws({ declares: ['citadel_proto', 'citadel_sdk'], vpnOnly: ['citadel_vpn'] });
  const off = treeArgs(w, 'off');
  assert.deepEqual(off.slice(off.indexOf('--exclude'), off.indexOf('--exclude') + 2), ['--exclude', 'citadel_vpn']);
  assert.ok(!off.includes('--features'));
  const on = treeArgs(w, 'on');
  assert.deepEqual(on.slice(on.indexOf('--exclude'), on.indexOf('--exclude') + 2), ['--exclude', 'citadel_vpn']);
  assert.equal(on[on.indexOf('--features') + 1], 'citadel_proto/vpn,citadel_sdk/vpn');
  assert.ok(on.includes('--locked') && on.includes('all'));
});

test('a leg runs over the declarers, narrowed by --only, and says so when there is none', () => {
  assert.match(legPlan(ws(), null).skip, /no package of \. declares `vpn`/);
  assert.deepEqual(legPlan(ws({ declares: ['a', 'b'] }), null).packages, ['a', 'b']);
  assert.deepEqual(legPlan(ws({ declares: ['a', 'b'] }), ['b', 'c']).packages, ['b']);
  assert.match(legPlan(ws({ declares: ['a'] }), ['c']).skip, /none of c/);
  assert.deepEqual(expandCommand(['cargo', 'test', '{packages}', '--features', 'vpn'], ['a', 'b']), ['cargo', 'test', '-p', 'a', '-p', 'b', '--features', 'vpn']);
});

test('what the scan expects follows the features the binary was built with', () => {
  assert.equal(expectFromFeatures('vendored,self-update'), 'absent');
  assert.equal(expectFromFeatures('vendored,vpn,self-update'), 'present');
  assert.equal(expectFromFeatures('vpnish'), 'absent');
});

test('the scan: absent when off, present when on, and the binary must be the kind named', () => {
  const marker = `${VPN_MARKER_PREFIX}compiled-in`;
  const one = (bytes, expect) => scanProblems({ files: [{ file: 'a', bytes }], kind: 'native', expect });
  assert.deepEqual(one(elfWith('nothing'), 'absent'), []);
  assert.match(one(elfWith(marker), 'absent').join(), /a holds "citadel-vpn-surface:compiled-in"/);
  assert.deepEqual(one(elfWith(marker), 'present'), []);
  assert.match(one(elfWith('nothing'), 'present').join(), /a holds no citadel-vpn-surface:/);
  assert.match(one(Buffer.from(`xx${marker}`), 'absent').join(), /not a native binary/);
  const two = [{ file: 'a', bytes: elfWith(marker) }, { file: 'b', bytes: elfWith('nothing') }];
  assert.match(scanProblems({ files: two, kind: 'native', expect: 'present' }).join(), /b holds no/);
});

test('a bundle holds the UI marker in some chunk when on, and no marker in any when off', () => {
  const ui = `${VPN_MARKER_PREFIX}ui-section`;
  const chunks = (text) => [{ file: 'index.js', bytes: Buffer.from('main') }, { file: 'vpn.js', bytes: Buffer.from(text) }];
  const bundle = (text, expect) => scanProblems({ files: chunks(text), kind: 'any', expect, marker: ui });
  assert.deepEqual(bundle(`x="${ui}"`, 'present'), []);
  assert.deepEqual(bundle('x', 'absent'), []);
  assert.match(bundle(`x="${ui}"`, 'absent').join(), /vpn.js holds "citadel-vpn-surface:ui-section"/);
  assert.match(bundle(`x="${VPN_MARKER_PREFIX}compiled-in"`, 'present').join(), /no file holds citadel-vpn-surface:ui-section/);
  assert.match(scanProblems({ files: [], kind: 'any', expect: 'absent', marker: ui }).join(), /nothing to scan/);
});

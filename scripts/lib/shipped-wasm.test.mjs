/** The check as CI runs it, against a scratch repository whose HEAD holds both committed packages. */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { scratchEnv, scratchGit } from './scratch-git.mjs';
import { PACKAGES } from './shipped-wasm.mjs';

const SCRIPTS = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLIENT = Buffer.from('\0asm client package bytes');
const AGENT = Buffer.from('\0asm agent package bytes');
const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function put(root, file, bytes) {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), bytes);
}

/** A repository with the check, and a production bundle beside it holding `shipped`. */
function run(shipped, args = ['--expect', 'client,agent', 'dist'], afterCommit = () => {}) {
  const root = mkdtempSync(join(tmpdir(), 'shipped-wasm-'));
  made.push(root);
  const { git } = scratchGit(root);
  for (const file of ['check-shipped-wasm-is-the-committed-pkg.mjs', 'lib/shipped-wasm.mjs']) cpSync(join(SCRIPTS, file), join(root, 'scripts', file));
  put(root, PACKAGES.client.committed, CLIENT);
  put(root, PACKAGES.agent.committed, AGENT);
  git(root, 'init', '-q');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'packages');
  for (const [file, bytes] of Object.entries(shipped)) put(root, file, bytes);
  afterCommit(root);
  const out = spawnSync('node', ['scripts/check-shipped-wasm-is-the-committed-pkg.mjs', ...args], { cwd: root, encoding: 'utf8', env: scratchEnv(process.env) });
  return { status: out.status, text: out.stdout + out.stderr };
}

const bundle = () => ({
  'dist/wasm/citadel_internal_service_wasm_client_bg.wasm': CLIENT,
  'dist/assets/citadel_internal_service_wasm_client_bg-CpDf26PG.wasm': CLIENT,
  'dist/assets/citadel_internal_service_wasm_agent_bg-DQOq56zd.wasm': AGENT,
  'dist/cdoc/cdoc_wasm_editor_bg.wasm': Buffer.from('\0asm another package'),
});
const oneByteOff = (bytes) => { const out = Buffer.from(bytes); out[out.length - 1] ^= 1; return out; };

test('a bundle of the committed packages passes', () => {
  const { status, text } = run(bundle());
  assert.equal(status, 0, text);
});

for (const [file, bytes] of Object.entries(bundle()).filter(([name]) => name.includes('internal_service'))) {
  test(`one changed byte in ${file} fails and is named`, () => {
    const { status, text } = run({ ...bundle(), [file]: oneByteOff(bytes) });
    assert.equal(status, 1, text);
    assert.ok(text.includes(file), text);
  });
}

test('a package that is absent fails: nothing compared is not a pass', () => {
  const shipped = bundle();
  delete shipped['dist/assets/citadel_internal_service_wasm_agent_bg-DQOq56zd.wasm'];
  const { status, text } = run(shipped);
  assert.equal(status, 1, text);
  assert.match(text, /dist.*no.*agent/s);
});

test('every directory named must hold it', () => {
  const { status, text } = run(bundle(), ['--expect', 'client', 'dist/wasm', 'dist/cdoc']);
  assert.equal(status, 1, text);
  assert.match(text, /dist\/cdoc/);
});

test('the reference is the commit, not a working copy something rebuilt', () => {
  const other = oneByteOff(CLIENT);
  const shipped = { ...bundle(), 'dist/wasm/citadel_internal_service_wasm_client_bg.wasm': other, 'dist/assets/citadel_internal_service_wasm_client_bg-CpDf26PG.wasm': other };
  const { status } = run(shipped, undefined, (root) => writeFileSync(join(root, PACKAGES.client.committed), other));
  assert.equal(status, 1);
});

test('an unknown or missing package name, and no directory, are refused', () => {
  assert.equal(run(bundle(), ['--expect', 'clients', 'dist']).status, 2);
  assert.equal(run(bundle(), ['dist']).status, 2);
  assert.equal(run(bundle(), ['--expect', 'client']).status, 2);
});

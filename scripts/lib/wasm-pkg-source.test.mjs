/**
 * sync-wasm-clients.sh hands out the page's WASM package either compiled here or as committed, and
 * its caller says which (WASM_PKG_SOURCE). These run the real functions, and hold each caller to
 * its choice: CI and the published image use the committed package, the one the live site serves.
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { load } from 'js-yaml';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (file) => readFileSync(join(ROOT, file), 'utf8');
const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/** The committed package in a scratch workspace, and the function run over it. */
function provide(source, prepare = () => {}) {
  // Real path: macOS's temp directory is a symlink, and node reports a script's resolved path.
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'wasm-pkg-source-')));
  made.push(root);
  mkdirSync(join(root, 'scripts/lib'), { recursive: true });
  for (const file of ['scripts/lib/wasm-pkg.sh', 'scripts/lib/pkg-content-hash.mjs', 'citadel-workspace-client-ts/pkg']) cpSync(join(ROOT, file), join(root, file), { recursive: true });
  const crate = join(root, 'agent/citadel-internal-service-wasm-client');
  mkdirSync(crate, { recursive: true });
  prepare(root);
  const env = { ...process.env, WORKSPACE_ROOT: root, INTERNAL_SERVICE_ROOT: join(root, 'agent') };
  delete env.WASM_PKG_SOURCE;
  if (source !== undefined) env.WASM_PKG_SOURCE = source;
  const out = spawnSync('bash', ['-ec', '. "$WORKSPACE_ROOT/scripts/lib/wasm-pkg.sh"; require_wasm_pkg_source; provide_wasm_pkg'], { env, encoding: 'utf8' });
  return { status: out.status, text: out.stdout + out.stderr, pkg: join(crate, 'pkg') };
}

test('unset, empty or unknown is refused, and the message names both choices', () => {
  for (const source of [undefined, '', 'Committed']) {
    const { status, text, pkg } = provide(source);
    assert.notEqual(status, 0, String(source));
    assert.match(text, /WASM_PKG_SOURCE.*build.*committed/s);
    assert.equal(existsSync(pkg), false);
  }
});

test('committed hands out the committed bytes', () => {
  const { status, text, pkg } = provide('committed');
  assert.equal(status, 0, text);
  for (const file of ['citadel_internal_service_wasm_client_bg.wasm', 'citadel_internal_service_wasm_client.js']) {
    assert.ok(readFileSync(join(pkg, file)).equals(readFileSync(join(ROOT, 'citadel-workspace-client-ts/pkg', file))), file);
  }
});

test('committed refuses a package that is not what its stamp says', () => {
  const { status, text } = provide('committed', (root) => {
    const file = join(root, 'citadel-workspace-client-ts/pkg/citadel_internal_service_wasm_client_bg.wasm');
    const bytes = readFileSync(file);
    bytes[bytes.length - 1] ^= 1;
    writeFileSync(file, bytes);
  });
  assert.notEqual(status, 0);
  assert.match(text, /stamp/);
});

test('the sync refuses an unstated source before it cleans anything', () => {
  const script = read('sync-wasm-clients.sh');
  const asked = script.indexOf('\nrequire_wasm_pkg_source');
  assert.ok(asked > 0 && asked < script.indexOf('Step 0: Clean'), 'require_wasm_pkg_source must come before step 0');
});

test('CI and the published image state committed; a developer states build', () => {
  for (const workflow of ['validate.yml', 'publish-images.yml']) {
    const top = read(`.github/workflows/${workflow}`).split(/^jobs:/m)[0];
    assert.match(top, /^env:[\s\S]*^ {2}WASM_PKG_SOURCE: committed$/m, workflow);
  }
  assert.match(read('.env.example'), /^WASM_PKG_SOURCE=build$/m);
  const { environment } = load(read('docker-compose.yml')).services['sync-wasm-client'];
  assert.ok(environment.includes('WASM_PKG_SOURCE=${WASM_PKG_SOURCE:-}'), 'compose hands the choice to the sync, unset included');
});

test('the sync image compiles with the toolchain the committed package is built with', () => {
  const pinned = /^WASM_RUST_TOOLCHAIN=(\S+)$/m.exec(read('scripts/wasm-toolchain.env'))[1];
  // Our GHCR copy of rust:<version>, by digest (copy-ci-base-images.yml); the version is the tag.
  const image = /^FROM ghcr\.io\/avarok-cybersecurity\/ci-base\/rust:([^@\s]+)@sha256:[0-9a-f]{64}$/m.exec(read('docker/sync/Dockerfile'))[1];
  assert.equal(image, pinned, 'docker/sync/Dockerfile and scripts/wasm-toolchain.env name different compilers');
});

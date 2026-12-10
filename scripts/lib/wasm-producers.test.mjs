// The producers-section reader and the release rule, on modules built here byte by byte, and on
// the committed binaries (which a release CLI made).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isReleaseProducer, lockedVersion, wasmBindgenProducer, wasmProducers } from './wasm-producers.mjs';

const leb = (n) => { const out = []; do { let b = n & 0x7f; n >>>= 7; if (n) b |= 0x80; out.push(b); } while (n); return out; };
const name = (s) => { const b = [...new TextEncoder().encode(s)]; return [...leb(b.length), ...b]; };
const section = (id, body) => [id, ...leb(body.length), ...body];
const HEADER = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];

/** A module whose producers section says wasm-bindgen wrote `version`, after an unrelated custom section. */
function moduleWith(version) {
  const producers = [...name('producers'), ...leb(1), ...name('processed-by'), ...leb(2), ...name('rustc'), ...name('1.100.0'), ...name('wasm-bindgen'), ...name(version)];
  return Uint8Array.from([...HEADER, ...section(0, [...name('name'), 1, 2, 3]), ...section(1, [0]), ...section(0, producers)]);
}

test('the release form names the commit; a cargo-installed CLI does not', () => {
  assert.equal(isReleaseProducer('0.2.108 (a788f58f9)', '0.2.108'), true);
  assert.equal(isReleaseProducer('0.2.108', '0.2.108'), false);
  assert.equal(isReleaseProducer('0.2.107 (a788f58f9)', '0.2.108'), false);
  assert.equal(isReleaseProducer('0.2.1080 (a788f58f9)', '0.2.108'), false);
  assert.equal(isReleaseProducer(null, '0.2.108'), false);
});

test("reads wasm-bindgen's version from a module's producers section, past other sections", () => {
  assert.equal(wasmBindgenProducer(moduleWith('0.2.108 (a788f58f9)')), '0.2.108 (a788f58f9)');
  assert.equal(wasmBindgenProducer(moduleWith('0.2.108')), '0.2.108');
  assert.deepEqual(wasmProducers(moduleWith('x'))['processed-by'].map((p) => p.name), ['rustc', 'wasm-bindgen']);
});

test('a module without a producers section records nothing, and bytes that are not wasm throw', () => {
  assert.equal(wasmBindgenProducer(Uint8Array.from([...HEADER, ...section(1, [0])])), null);
  assert.throws(() => wasmProducers(Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8])), /not a WebAssembly module/);
  assert.throws(() => wasmProducers(Uint8Array.from([...HEADER, 0, 50, 1])), /runs past the module/);
});

test('the committed binaries were made by the wasm-bindgen release the lock names', () => {
  const version = lockedVersion(readFileSync('citadel-internal-service/Cargo.lock', 'utf8'), 'wasm-bindgen');
  for (const file of ['citadel-workspace-client-ts/pkg/citadel_internal_service_wasm_client_bg.wasm',
    'citadel-workspace-client-ts/agent-pkg/citadel_internal_service_wasm_agent_bg.wasm']) {
    assert.ok(isReleaseProducer(wasmBindgenProducer(readFileSync(file)), version), file);
  }
});

test('lockedVersion takes exactly one entry, and refuses none or two', () => {
  const lock = (...vs) => vs.map((v) => `[[package]]\nname = "wasm-bindgen"\nversion = "${v}"\n`).join('\n') + '[[package]]\nname = "wasm-bindgen-macro"\nversion = "9.9.9"\n';
  assert.equal(lockedVersion(lock('0.2.108'), 'wasm-bindgen'), '0.2.108');
  assert.throws(() => lockedVersion(lock(), 'wasm-bindgen'), /0 times/);
  assert.throws(() => lockedVersion(lock('0.2.108', '0.2.100'), 'wasm-bindgen'), /2 times/);
});

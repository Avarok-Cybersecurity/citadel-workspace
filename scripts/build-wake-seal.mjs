#!/usr/bin/env node
/**
 * Builds the wake seal (citadel-wake-seal: a Web Push wake notice sealed to a device's
 * ML-KEM-768 key) and vendors the binary at its stable URL under
 * citadel-workspaces/public/wake-seal/, beside the loader every host uses (wake-seal.js), with
 * PROVENANCE.json. The service worker fetches it from there; the tenant object imports the same
 * file, so both sides run one build.
 *
 *   node scripts/build-wake-seal.mjs            rebuild; write the vendored files
 *   node scripts/build-wake-seal.mjs --check    rebuild and compare; write nothing
 *
 * Reproducible as the codec is: the crate's rust-toolchain.toml pins the compiler, --locked the
 * lockfile, absolute paths are remapped, and the build has its own target directory. Raw exports
 * and no imports, so no wasm-bindgen.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWasm, failer, sha256, writeOrCheck } from './lib/vendored-wasm.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CRATE = join(ROOT, 'citadel-wake-seal');
const PUBLIC = join(ROOT, 'citadel-workspaces', 'public', 'wake-seal');
const check = process.argv.includes('--check');
const fail = failer('build-wake-seal');

const built = buildWasm({
  root: ROOT,
  cwd: CRATE,
  cargoArgs: [],
  targetDir: join(ROOT, 'target', 'wake-seal'),
  wasmFile: 'citadel_wake_seal.wasm',
  fail,
});
const wasm = readFileSync(built);
const files = {
  [join(PUBLIC, 'wake_seal.wasm')]: wasm,
  [join(PUBLIC, 'PROVENANCE.json')]: Buffer.from(`${JSON.stringify({ source: 'citadel-wake-seal', wasm_sha256: sha256(wasm), wasm_bytes: wasm.length }, null, 2)}\n`),
};
const wrote = writeOrCheck({ root: ROOT, files, check, label: 'build-wake-seal', rebuild: 'node scripts/build-wake-seal.mjs', fail });
if (wrote) console.log(`build-wake-seal: ${sha256(wasm)}  wake_seal.wasm (${wasm.length} bytes)`);

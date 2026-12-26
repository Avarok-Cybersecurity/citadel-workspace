#!/usr/bin/env node
/**
 * The document engine (citadel-docs/'s cdoc-wasm) vendored into the UI: the editor and PDF binaries
 * and their glue, the Carlito faces, the hyphenation patterns, their typed manifests, and
 * citadel-workspaces/vendor/cdoc/PROVENANCE.json naming the toolchain they were built with
 * (scripts/lib/cdoc-engine-vendor.mjs says what goes where).
 *
 *   node scripts/build-cdoc-engine.mjs --check    build citadel-docs/ and compare; writes nothing
 *   node scripts/build-cdoc-engine.mjs --rebuild  build citadel-docs/ and vendor it
 *
 * The recipe (citadel-docs/scripts/build-wasm.sh: rust-toolchain.toml, Cargo.lock's wasm-bindgen,
 * scripts/wasm-tools.env's wasm-opt, every absolute path mapped) is reproducible per host platform,
 * not across them: cargo's metadata hash takes the host, so a Mac build of the same source lays the
 * binary out differently (measured: 2.2 MB of 2.3 MB differ), as scripts/wasm-toolchain.env found
 * for the agent's pkg. The committed engine is the Linux x86_64 build, so both modes refuse any
 * other host. Validate's browser job runs --check; when the source moved it also uploads what it
 * built as the artifact 'cdoc-engine-vendored': unpack that over citadel-workspaces/ and commit it.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { failer, writeOrCheck } from './lib/wasm-glue-vendor.mjs';
import { PLACES, vendoredEngine } from './lib/cdoc-engine-vendor.mjs';
import { reader, withBuild } from './lib/cdoc-engine-source.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const UI = join(ROOT, 'citadel-workspaces');
const SOURCE = join(ROOT, 'citadel-docs');
const TAG = 'build-cdoc-engine';
const fail = failer(TAG);

const [mode, ...rest] = process.argv.slice(2);
if (rest.length > 0 || !['--check', '--rebuild'].includes(mode)) fail('usage: build-cdoc-engine.mjs --check | --rebuild');
if (process.platform !== 'linux' || process.arch !== 'x64') {
  fail(`the committed engine is the Linux x86_64 build, and ${process.platform} ${process.arch} builds other bytes from the same source. ` +
    "CI judges it; when the source moved, commit the 'cdoc-engine-vendored' artifact of validate's browser job.");
}

try {
  const read = (built) => (dir, file) => (dir === 'built' ? reader(built)(file) : reader(join(SOURCE, dir))(file));
  const { files, provenance } = withBuild(join(ROOT, 'target', 'cdoc-engine'), SOURCE, (built) => vendoredEngine({ read: read(built) }));
  if (mode === '--check') {
    const committed = JSON.parse(readFileSync(join(UI, PLACES.provenance), 'utf8'));
    for (const tool of ['rustc', 'wasm_bindgen_version', 'wasm_opt_version']) {
      if (provenance[tool] !== committed[tool]) fail(`this build used ${tool} ${provenance[tool]}, where the committed engine records ${committed[tool]}.`);
    }
  }
  writeOrCheck({
    root: ROOT,
    files: Object.fromEntries(Object.entries(files).map(([place, bytes]) => [join(UI, place), bytes])),
    check: mode === '--check',
    fail,
    tag: TAG,
    rebuild: "validate, take its browser job's 'cdoc-engine-vendored' artifact",
  });
  for (const [name, a] of Object.entries(provenance.artefacts)) console.log(`${TAG}: ${a.wasm_sha256}  ${name} (${a.wasm_bytes} bytes)`);
} catch (error) {
  fail(error.message);
}

#!/usr/bin/env node
/**
 * The document engine (citadel-docs' cdoc-wasm) vendored into the UI: the editor and PDF binaries
 * and their glue, the Carlito faces, the hyphenation patterns, their typed manifests, and
 * citadel-workspaces/vendor/cdoc/PROVENANCE.json naming the citadel-docs commit and the toolchain
 * they were built with (scripts/lib/cdoc-engine-vendor.mjs says what goes where).
 *
 *   node scripts/build-cdoc-engine.mjs --check            the recorded commit's build, compared; writes nothing
 *   node scripts/build-cdoc-engine.mjs --from-ci <commit> vendor citadel-docs CI's build of <commit>
 *   node scripts/build-cdoc-engine.mjs --rebuild <commit> build <commit> and vendor it (CI only)
 *
 * Committed engine files come from CI, never from a local build: --from-ci downloads the
 * `cdoc-wasm` artifact citadel-docs CI built for the commit (gh's credentials), and the
 * cdoc-engine-vendor workflow runs --rebuild and offers the result as an artifact.
 *
 * --check holds what is committed to the bytes the recorded commit builds with its pinned recipe
 * (citadel-docs' scripts/build-wasm.sh: rust-toolchain.toml, Cargo.lock's wasm-bindgen,
 * scripts/wasm-tools.env's wasm-opt, every absolute path mapped). That recipe is reproducible per
 * host platform, not across them: cargo's metadata hash takes the host, so a Mac build of the same
 * commit lays the binary out differently (measured: 2.2 MB of 2.3 MB differ), as
 * scripts/wasm-toolchain.env found for the agent's pkg. The committed engine is the Linux x86_64
 * build CI makes. So on Linux x86_64 (the validate job) --check rebuilds the commit itself, and
 * needs the pinned tools on PATH; elsewhere it compares with citadel-docs CI's own build of that
 * commit (its `cdoc-wasm` artifact, kept 90 days; dispatch citadel-docs CI to make another).
 *
 * The source is fetched into target/cdoc-engine/citadel-docs (a checkout CI placed there at the
 * commit is used as it is); the cargo target is target/cdoc-engine/cargo.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { failer, writeOrCheck } from './lib/wasm-glue-vendor.mjs';
import { PLACES, vendoredEngine } from './lib/cdoc-engine-vendor.mjs';
import { isCommit, reader, sourceAt, withBuild, withCiArtifact } from './lib/cdoc-engine-source.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const UI = join(ROOT, 'citadel-workspaces');
const WORK = join(ROOT, 'target', 'cdoc-engine');
const TAG = 'build-cdoc-engine';
const fail = failer(TAG);
const USAGE = 'usage: build-cdoc-engine.mjs --check | --from-ci <commit> | --rebuild <commit>';

const [mode, given, ...rest] = process.argv.slice(2);
if (rest.length > 0) fail(USAGE);
if (mode !== '--check' && !isCommit(given)) fail(`${USAGE}\n<commit> is a full 40-character citadel-docs commit, not '${given ?? ''}'.`);
if (mode === '--check' && given !== undefined) fail(USAGE);
if (mode === '--rebuild' && process.env.GITHUB_ACTIONS !== 'true') {
  fail('--rebuild is the cdoc-engine-vendor workflow\'s: committed engine files come from CI. Locally, use --from-ci <commit>.');
}

const REFERENCE_HOST = process.platform === 'linux' && process.arch === 'x64';

const recorded = () => {
  const commit = JSON.parse(readFileSync(join(UI, PLACES.provenance), 'utf8')).citadel_docs_commit;
  if (!isCommit(commit)) fail(`${PLACES.provenance} names no citadel-docs commit.`);
  return commit;
};

/** The vendored files from `built` (a build-wasm.sh output) and the source tree of `commit`. */
function vendor(commit, source, built) {
  const read = (dir, file) => (dir === 'built' ? reader(built)(file) : reader(join(source, dir))(file));
  return vendoredEngine({ read, commit });
}

function finish(commit, vendored, check) {
  const files = Object.fromEntries(Object.entries(vendored.files).map(([place, bytes]) => [join(UI, place), bytes]));
  writeOrCheck({
    root: ROOT,
    files,
    check,
    fail,
    tag: TAG,
    rebuild: `node scripts/build-cdoc-engine.mjs --from-ci ${commit}`,
  });
  if (!check) {
    for (const [name, a] of Object.entries(vendored.provenance.artefacts)) console.log(`${TAG}: ${a.wasm_sha256}  ${name} (${a.wasm_bytes} bytes)`);
    console.log(`${TAG}: vendored citadel-docs ${commit} (${vendored.provenance.rustc}, wasm-bindgen ${vendored.provenance.wasm_bindgen_version}, wasm-opt ${vendored.provenance.wasm_opt_version}).`);
  }
}

try {
  if (mode === '--check') {
    const commit = recorded();
    const committed = JSON.parse(readFileSync(join(UI, PLACES.provenance), 'utf8'));
    const source = sourceAt(WORK, commit);
    console.log(REFERENCE_HOST ? `${TAG}: rebuilding citadel-docs ${commit} here (Linux x86_64, the reference build).`
      : `${TAG}: comparing with citadel-docs CI's Linux x86_64 build of ${commit} (this host's build differs by platform).`);
    const vendored = REFERENCE_HOST ? withBuild(WORK, source, (built) => vendor(commit, source, built))
      : withCiArtifact(commit, (built) => vendor(commit, source, built));
    for (const tool of ['rustc', 'wasm_bindgen_version', 'wasm_opt_version']) {
      if (vendored.provenance[tool] !== committed[tool]) {
        fail(`this build used ${tool} ${vendored.provenance[tool]}, where the committed engine records ${committed[tool]}.`);
      }
    }
    finish(commit, vendored, true);
  } else if (mode === '--from-ci') {
    const source = sourceAt(WORK, given);
    finish(given, withCiArtifact(given, (built) => vendor(given, source, built)), false);
  } else if (mode === '--rebuild') {
    const source = sourceAt(WORK, given);
    finish(given, withBuild(WORK, source, (built) => vendor(given, source, built)), false);
  } else {
    fail(USAGE);
  }
} catch (error) {
  fail(error.message);
}

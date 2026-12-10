/**
 * The committed binary names the wasm-bindgen RELEASE it was made with, at the version the agent's
 * Cargo.lock resolves (lib/wasm-producers.mjs has the rule; this is its file I/O). A pkg made by a
 * `cargo install`ed CLI records the version without the release's commit, so it is refused at
 * commit time here, not first by wasm-rebuild-diff in the merge queue.
 */
import { readFileSync } from 'node:fs';
import { isReleaseProducer, lockedVersion, wasmBindgenProducer } from './wasm-producers.mjs';

const LOCK = 'citadel-internal-service/Cargo.lock';

/** Null when `wasmPath` passes; otherwise what is wrong, for the caller to print and fail on. */
export function releaseProducerFailure(wasmPath) {
  const version = lockedVersion(readFileSync(LOCK, 'utf8'), 'wasm-bindgen');
  const recorded = wasmBindgenProducer(readFileSync(wasmPath));
  if (isReleaseProducer(recorded, version)) return null;
  return `${wasmPath} records wasm-bindgen ${recorded === null ? '(nothing)' : JSON.stringify(recorded)}; ` +
    `the committed pkg is made by the wasm-bindgen ${version} release, which records "${version} (<commit>)". ` +
    'A CLI built by `cargo install` (wasm-pack\'s fallback when its download fails) records no commit, and its ' +
    'bytes differ from the release\'s. Rebuild with scripts/install-wasm-toolchain.sh\'s wasm-bindgen ' +
    '(scripts/regenerate-committed-pkg.sh, or dispatch wasm-rebuild-diff).';
}

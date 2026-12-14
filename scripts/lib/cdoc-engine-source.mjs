/**
 * The I/O behind scripts/build-cdoc-engine.mjs: a build of citadel-docs/ with its own recipe
 * (scripts/build-wasm.sh, which pins the tools and maps every absolute path, so the same source
 * builds the same bytes in any directory). The cargo target is target/cdoc-engine of this checkout.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** A reader over one directory, for vendoredEngine's `read`. */
export const reader = (dir) => (file) => readFileSync(join(dir, file));

const RECIPE_OWNS = new Set(['RUSTFLAGS', 'CARGO_ENCODED_RUSTFLAGS', 'RUSTUP_TOOLCHAIN']);

/**
 * Builds `source` with its own scripts/build-wasm.sh into a fresh directory and hands it to `use`.
 * The recipe takes its flags and compiler from the source: an inherited RUSTFLAGS,
 * CARGO_ENCODED_RUSTFLAGS or RUSTUP_TOOLCHAIN would replace them, so they are not passed on.
 */
export function withBuild(cargoTarget, source, use) {
  const out = mkdtempSync(join(tmpdir(), 'cdoc-engine-'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !RECIPE_OWNS.has(name)));
  const script = join(source, 'scripts', 'build-wasm.sh');
  try {
    const r = spawnSync(script, [out], { cwd: source, stdio: ['ignore', 'inherit', 'inherit'], env: { ...env, CARGO_TARGET_DIR: cargoTarget } });
    if (r.error) throw new Error(`${script}: ${r.error.message}`);
    if (r.status !== 0) throw new Error(`${script} exited ${r.status ?? r.signal}`);
    return use(out);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

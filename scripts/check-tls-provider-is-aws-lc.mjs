#!/usr/bin/env node
/**
 * ring is compiled nowhere, and the browser's wasm carries neither ring nor aws-lc
 * (docs/plans/aws-lc-rs.md). Every TLS connection is post-quantum on aws-lc-rs; ring has no
 * post-quantum group, and any crate's default feature (quinn, reqwest, ureq, rcgen, wtransport)
 * brings it back through feature unification without a line of ours naming it.
 *
 * - every tracked lock, for every native release target: `cargo tree -i ring` is empty;
 * - the wasm packages, for wasm32-unknown-unknown: no ring, aws-lc-sys or aws-lc-rs;
 * - no source names ring's rustls provider.
 *
 * Pure rules: scripts/lib/tls-provider.mjs. Control: give citadel_wire's quinn the `rustls-ring`
 * feature and this fails for every lock that compiles the SDK.
 *
 * Usage: node scripts/check-tls-provider-is-aws-lc.mjs   (reads git ls-files)
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lockDirs } from './lib/lockfile-completeness.mjs';
import { cargoFor } from './lib/cargo-toolchains.mjs';
import { AT_ONCE, sideBySide } from './lib/side-by-side.mjs';
import { NATIVE_TARGETS, WASM_FORBIDDEN, WASM_PACKAGES, ringProviderUses, treeFinding } from './lib/tls-provider.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];

const tree = async (dir, crate, args) =>
  treeFinding(crate, await cargo(dir, ['tree', '--locked', ...args, '-i', crate]));

/**
 * ring in one lock, per target. All targets are asked about at once first: that graph holds every
 * target's own (features only add), so nothing there is nothing anywhere. A finding is then asked
 * about target by target, which says where, and whether any one target really compiles it.
 */
async function ringIn(dir) {
  const about = (targets) => tree(dir, 'ring', [...targets.flatMap((t) => ['--target', t]), '--all-features', '-e', 'normal,build,dev']);
  if (await about(NATIVE_TARGETS) === null) return [];
  const each = await Promise.all(NATIVE_TARGETS.map(async (target) => [target, await about([target])]));
  return each.filter(([, finding]) => finding).map(([target, finding]) => `${dir} [${target}]: ring ${finding}`);
}

const dirs = lockDirs(execFileSync('git', ['ls-files', '-z', '--', 'Cargo.lock', '*/Cargo.lock'], { cwd: ROOT, encoding: 'utf8' }));
if (dirs.length === 0) {
  console.error('FAIL: git ls-files found no tracked Cargo.lock; this gate would judge nothing.');
  process.exit(1);
}

const cargo = await cargoFor(ROOT, [...dirs, ...WASM_PACKAGES.map(({ dir }) => dir)], process.env);
const perLock = await sideBySide(dirs, ringIn, AT_ONCE);
dirs.forEach((dir, i) => {
  failures.push(...perLock[i]);
  console.log(`${perLock[i].length ? 'FAIL' : 'ok  '} ${dir}`);
});

for (const { dir, packages } of WASM_PACKAGES) {
  const pkgArgs = packages.flatMap((p) => ['-p', p]);
  const trees = await sideBySide(WASM_FORBIDDEN, (crate) => tree(dir, crate, ['--target', 'wasm32-unknown-unknown', ...pkgArgs, '-e', 'normal,build']), AT_ONCE);
  const found = trees.flatMap((finding, i) => (finding ? [`${dir} [wasm32] ${packages.join(', ')}: ${WASM_FORBIDDEN[i]} ${finding}`] : []));
  failures.push(...found);
  console.log(`${found.length ? 'FAIL' : 'ok  '} ${dir} (wasm32)`);
}

const grep = spawnSync('git', ['grep', '-nE', 'ring', '--', '*.rs'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
if (grep.status !== 0 && grep.status !== 1) {
  failures.push(`git grep failed: ${grep.stderr.trim()}`);
} else {
  for (const line of ringProviderUses(grep.stdout)) failures.push(`names ring's provider: ${line}`);
}

if (failures.length) {
  console.error(`\nFAIL: ${failures.length} problem(s):\n  ${failures.join('\n  ')}`);
  console.error('\nTake ring out: name the crate\'s aws-lc-rs feature with default-features = false (docs/plans/aws-lc-rs.md).');
  process.exit(1);
}
console.log('\nok: ring is compiled nowhere, and the wasm packages carry neither ring nor aws-lc.');

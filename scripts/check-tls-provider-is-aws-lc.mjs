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
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lockDirs } from './lib/lockfile-completeness.mjs';
import { NATIVE_TARGETS, WASM_FORBIDDEN, WASM_PACKAGES, ringProviderUses, treeFinding } from './lib/tls-provider.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const failures = [];

function tree(dir, crate, args) {
  const run = spawnSync('cargo', ['tree', '--locked', ...args, '-i', crate], {
    cwd: join(ROOT, dir),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return treeFinding(crate, { status: run.status, stdout: run.stdout ?? '', stderr: run.stderr ?? '' });
}

const dirs = lockDirs(execFileSync('git', ['ls-files', '-z', '--', 'Cargo.lock', '*/Cargo.lock'], { cwd: ROOT, encoding: 'utf8' }));
if (dirs.length === 0) {
  console.error('FAIL: git ls-files found no tracked Cargo.lock; this gate would judge nothing.');
  process.exit(1);
}

for (const dir of dirs) {
  const found = NATIVE_TARGETS.flatMap((target) => {
    const finding = tree(dir, 'ring', ['--target', target, '--all-features', '-e', 'normal,build,dev']);
    return finding ? [`${dir} [${target}]: ring ${finding}`] : [];
  });
  failures.push(...found);
  console.log(`${found.length ? 'FAIL' : 'ok  '} ${dir}`);
}

for (const { dir, packages } of WASM_PACKAGES) {
  const pkgArgs = packages.flatMap((p) => ['-p', p]);
  const found = WASM_FORBIDDEN.flatMap((crate) => {
    const finding = tree(dir, crate, ['--target', 'wasm32-unknown-unknown', ...pkgArgs, '-e', 'normal,build']);
    return finding ? [`${dir} [wasm32] ${packages.join(', ')}: ${crate} ${finding}`] : [];
  });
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

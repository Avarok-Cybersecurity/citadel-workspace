#!/usr/bin/env node
/**
 * Re-pins every Citadel SDK reference in this repository to the revision the agent pins, refreshes
 * every lock that holds the SDK, and then requires ONE SDK revision across every lock -- the
 * parent's, each sub-workspace's (citadel-workspace-codec, tools/*, deploy/tenant-worker) and the
 * agent's. The types-bump workflow runs it after moving the agent pointer; see
 * scripts/lib/sdk-repin.mjs for why moving the pointer alone left the parent on two revisions.
 *
 * The agent is the source of truth because its pointer is what the bot follows: the parent's crates
 * that reach the agent through path dependencies get the agent's SDK whatever the parent says, so
 * the parent can only agree with it, never the other way round.
 *
 * Usage: node scripts/repin-sdk-to-agent.mjs   (needs cargo; fetches the SDK revision once)
 */
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lockDirs } from './lib/lockfile-completeness.mjs';
import { agentSdkRev, manifestSdkRevs, repinManifest, skew, usesSdk } from './lib/sdk-repin.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const AGENT = 'citadel-internal-service';
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const tracked = (...specs) =>
  execFileSync('git', ['ls-files', '-z', '--', ...specs], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
const lockOf = (dir) => (dir === '.' ? 'Cargo.lock' : `${dir}/Cargo.lock`);

const rev = agentSdkRev(read(`${AGENT}/Cargo.toml`), `${AGENT}/Cargo.toml`);
console.log(`agent pins ${rev}`);

// Symlinks are skipped: citadel-workspace-codec/parent/ mirrors the root with them, and writing
// through one would rewrite its target a second time. The server image's substitute manifests
// (docker/workspace-server/*Cargo.docker.toml) are included: no lock records them, and the image
// builds whatever SDK they name (scripts/check-docker-workspace-manifest.mjs).
let moved = 0;
for (const file of tracked('Cargo.toml', '*/Cargo.toml', '*Cargo.docker.toml')) {
  if (lstatSync(join(ROOT, file)).isSymbolicLink()) continue;
  const text = read(file);
  if (manifestSdkRevs(text, file).size === 0) continue;
  const out = repinManifest(text, rev, file);
  if (out === text) continue;
  writeFileSync(join(ROOT, file), out);
  console.log(`  ${file}: re-pinned`);
  moved += 1;
}
console.log(`${moved} manifest(s) re-pinned`);

const dirs = lockDirs(tracked('Cargo.lock', '*/Cargo.lock').join('\0'));
if (dirs.length === 0) throw new Error('git ls-files found no tracked Cargo.lock; nothing would be judged');

// `--workspace` moves nothing a manifest does not now require (lockfile-completeness.mjs's
// fixCommand), so the SDK source changes and unrelated crates stay where they were. Run in the
// lock's directory so its rust-toolchain.toml, if any, picks the compiler.
for (const dir of dirs.filter((d) => usesSdk(read(lockOf(d))))) {
  console.log(`  ${lockOf(dir)}: cargo update --workspace`);
  execFileSync('cargo', ['update', '--workspace', '--manifest-path', 'Cargo.toml'], { cwd: join(ROOT, dir), stdio: 'inherit' });
}

const locks = [...dirs.map(lockOf), `${AGENT}/Cargo.lock`].map((path) => ({ path, text: read(path) }));
const stray = skew(locks, rev);
if (stray.length > 0) {
  console.error(`FAIL: ${stray.length} SDK pin(s) are not the agent's ${rev}:\n  ${stray.join('\n  ')}`);
  console.error('A manifest outside this repository (the agent, or a nested crate) still names another revision.');
  process.exit(1);
}
console.log(`one SDK revision (${rev}) across ${locks.length} lockfiles`);

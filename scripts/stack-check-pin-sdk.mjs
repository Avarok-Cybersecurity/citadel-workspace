#!/usr/bin/env node
/**
 * Pin the whole checked-out stack (parent, agent submodule, ILM inside it) to one SDK commit, as
 * the parent PR that moves the pin would: every tracked manifest's Citadel-Protocol rev, then
 * every tracked Cargo.lock that holds the SDK refreshed with `cargo update -p <sdk> --precise`,
 * which unlocks only the SDK and what it requires. A published crate that moves with it is what
 * that SDK needs, and the parent PR moving the pin carries the same move, so each is reported as a
 * warning (lib/sdk-pin.mjs lists them), not refused: refusing failed every SDK commit that raised
 * a dependency, judging that it changed rather than whether it works. Used by stack-check.yml.
 *
 *   node scripts/stack-check-pin-sdk.mjs <40-character Citadel-Protocol commit>
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { appendFileSync, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SDK_GIT, lockChanges, repinManifest } from './lib/sdk-pin.mjs';
import { packages } from './lib/lock-closure.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const sha = process.argv[2] ?? '';
if (!/^[0-9a-f]{40}$/.test(sha)) {
  console.error(`stack-check-pin-sdk: give the full 40-character SDK commit, not '${sha}'.`);
  process.exit(2);
}

const tracked = execFileSync('git', ['ls-files', '--recurse-submodules', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
  .split('\0').filter(Boolean)
  // A symlinked manifest (citadel-workspace-codec/parent/) is the file it points at, pinned once.
  .filter((p) => !lstatSync(join(ROOT, p)).isSymbolicLink());
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

let pins = 0;
const manifests = tracked.filter((p) => /(^|\/)Cargo[^/]*\.toml$/.test(p) && read(p).includes(SDK_GIT));
for (const path of manifests) {
  const { text, changed } = repinManifest(read(path), sha);
  if (changed > 0) writeFileSync(join(ROOT, path), text);
  pins += changed;
  console.log(`  ${path}: ${changed} SDK pin(s) moved`);
}
if (manifests.length === 0) {
  console.error('stack-check-pin-sdk: no tracked manifest pins the SDK; the layout changed, so nothing here can be trusted.');
  process.exit(1);
}

const moves = [];
for (const lock of tracked.filter((p) => /(^|\/)Cargo\.lock$/.test(p) && read(p).includes(SDK_GIT))) {
  const before = read(lock);
  const sdkPackage = packages(before).find((p) => p.source.startsWith(`git+${SDK_GIT}?`));
  execFileSync('cargo', ['update', '--manifest-path', join(ROOT, dirname(lock), 'Cargo.toml'), '-p', sdkPackage.name, '--precise', sha],
    { cwd: join(ROOT, dirname(lock)), stdio: ['ignore', 'inherit', 'inherit'] });
  const { moved, added, dropped } = lockChanges(before, read(lock));
  console.log(`  ${lock}: refreshed; ${added.length} crate(s) added, ${dropped.length} dropped`);
  for (const k of added) console.log(`    + ${k}`);
  for (const k of dropped) console.log(`    - ${k}`);
  moves.push(...[...moved, ...added.map((k) => `${k} added`), ...dropped.map((k) => `${k} dropped`)].map((m) => `${lock}: ${m}`));
}
for (const m of moves) console.log(`::warning title=moves with the SDK::${m}`);
// For the verdict, which prints every one (stack-check.yml): `moves`, one per line.
if (process.env.GITHUB_OUTPUT) {
  const end = `MOVES_${randomBytes(16).toString('hex')}`;
  appendFileSync(process.env.GITHUB_OUTPUT, `moves<<${end}\n${moves.join('\n')}\n${end}\n`);
}
console.log(`stack-check-pin-sdk: ${pins} pin(s) in ${manifests.length} manifest(s) now name ${sha}.`);

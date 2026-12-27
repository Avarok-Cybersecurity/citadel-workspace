#!/usr/bin/env node
/**
 * cargo deny over every tracked Cargo.lock, with the root deny.toml: a new advisory, a licence
 * outside its list, or a crate from an unlisted source fails.
 *
 * The allowlist is judged too (scripts/lib/cargo-deny-allowlist.mjs): every entry gives its
 * reason and the date it was reviewed, none has lapsed, and an ignored advisory that no lock has
 * any more fails, so a fixed crate takes its entry with it.
 *
 * Online: cargo deny fetches the RustSec database before it judges, and that fetch is the point. Without a
 * link, and never in CI, a copy fetched in the last week will do (scripts/lib/advisory-db.mjs).
 *
 * Usage: node scripts/check-cargo-deny.mjs   (from anywhere; reads git ls-files)
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyHere, couldNotReach, databasePath } from './lib/advisory-db.mjs';
import { lockDirs } from './lib/lockfile-completeness.mjs';
import { cargoFor } from './lib/cargo-toolchains.mjs';
import { AT_ONCE, sideBySide } from './lib/side-by-side.mjs';
import { allowlistEntries, entryProblems, notDetected, unusedEverywhere } from './lib/cargo-deny-allowlist.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = join(ROOT, 'deny.toml');

if (spawnSync('cargo', ['deny', '--version'], { stdio: 'ignore' }).status !== 0) {
  console.error('FAIL: cargo deny is not installed (cargo install cargo-deny --locked), so no lock can be judged.');
  process.exit(1);
}

const config = readFileSync(CONFIG, 'utf8');
const entries = allowlistEntries(config);
const failures = entryProblems(entries, new Date().toISOString().slice(0, 10));

const dirs = lockDirs(execFileSync('git', ['ls-files', '-z', '--', 'Cargo.lock', '*/Cargo.lock'], { cwd: ROOT, encoding: 'utf8' }));
if (dirs.length === 0) {
  console.error('FAIL: git ls-files found no tracked Cargo.lock; this gate would judge nothing.');
  process.exit(1);
}

/** When the database under `path` was last fetched: git writes FETCH_HEAD on each fetch, changed or not. The oldest, were there several. */
function fetchedAt(path) {
  const heads = existsSync(path) ? readdirSync(path).map((name) => join(path, name, '.git/FETCH_HEAD')).filter((head) => existsSync(head)) : [];
  return heads.length === 0 ? null : Math.min(...heads.map((head) => statSync(head).mtimeMs));
}

const missingPerLock = [];
const cargo = await cargoFor(ROOT, ['.'], process.env); // every one runs at the root, over another manifest
const deny = (dir, ...options) => cargo('.', ['deny', '--manifest-path', join(ROOT, dir, 'Cargo.toml'), '--locked', '--format', 'json',
  'check', ...options, '--config', CONFIG, 'advisories', 'licenses', 'bans', 'sources']);
// The first fetches the advisories; the rest judge that same copy, side by side.
const [first, ...others] = dirs;
let judged = await deny(first);
if (judged.status !== 0 && couldNotReach(judged.stderr)) {
  const { use, say } = copyHere({ ci: Boolean(process.env.CI), fetchedAt: fetchedAt(databasePath(config, homedir())), now: Date.now() });
  if (!use) {
    console.error(`FAIL: ${say}. No lock was judged: this is the network, not a finding.`);
    process.exit(1);
  }
  console.log(say);
  judged = await deny(first, '--disable-fetch');
}
const runs = [judged, ...await sideBySide(others, (dir) => deny(dir, '--disable-fetch'), AT_ONCE)];
for (const [i, dir] of dirs.entries()) {
  const { status, stderr } = runs[i];
  missingPerLock.push(notDetected(stderr));
  if (status === 0) {
    console.log(`ok   ${dir}`);
    continue;
  }
  const errors = stderr.split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line))
    .filter(({ type, fields }) => type === 'diagnostic' && fields?.severity === 'error')
    .map(({ fields }) => `${fields.code}: ${fields.message} (${fields.graphs?.map((g) => `${g.Krate?.name}@${g.Krate?.version}`).join(', ') ?? ''})`);
  failures.push(`${dir}: cargo deny exited ${status}\n    ${[...new Set(errors)].join('\n    ') || stderr.trim().split('\n').slice(-5).join('\n    ')}`);
  console.log(`FAIL ${dir}`);
}

const ignored = entries.filter(({ kind }) => kind === 'advisory').map(({ what }) => what);
for (const id of unusedEverywhere(ignored, missingPerLock)) {
  failures.push(`deny.toml ignores ${id}, which no tracked lock has any more: remove its entry`);
}

if (failures.length > 0) {
  console.error(`\nFAIL: ${failures.length} problem(s):\n  ${failures.join('\n  ')}`);
  console.error('\nFix the dependency where a fixed version exists; otherwise add an entry to deny.toml that says why it is safe here, with "Reviewed YYYY-MM-DD".');
  process.exit(1);
}
console.log(`\nPASS: ${dirs.length} lockfiles; ${entries.length} allowlist entries, each reasoned, reviewed and in use.`);

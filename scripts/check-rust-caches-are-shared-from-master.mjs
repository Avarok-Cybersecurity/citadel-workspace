#!/usr/bin/env node
/**
 * Every Rust cache is saved from master only, every key a validation job reads is written by
 * ci-cache-warm.yml, and every job sharing a key computes the same key (scripts/lib/rust-cache-keys.mjs
 * says why each rule exists).
 *
 * Found by reading merge-queue run 49193859668's restore logs: agent.yml's Windows test leg read a
 * key that nothing on master ever saved ("No cache found" on every run), the macOS and in-page legs
 * had no cache, and the windows-agent cache was saved by every pull request and queue run, 2 GB at a
 * time, where no other ref could read it. Each was green and slow, which nothing reports.
 *
 * js-yaml, so it runs where `npm ci` has (validate.yml unit-tests), and it FAILS without it, as
 * check-workflows-parse does: a gate that skips when it cannot parse reports what it never checked.
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rustCacheProblems, rustCacheSteps } from './lib/rust-cache-keys.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = join(ROOT, '.github/workflows');
const WARM = 'ci-cache-warm.yml';

let load;
try {
  ({ load } = await import('js-yaml'));
} catch {
  console.error('FAIL: js-yaml is not installed (run `npm ci` at the repository root); nothing was checked.');
  process.exit(1);
}

if (!existsSync(join(DIR, WARM))) {
  console.error(`FAIL: .github/workflows/${WARM} is missing: no job saves the Rust caches from master.`);
  process.exit(1);
}

const workflows = readdirSync(DIR)
  .filter((f) => /\.ya?ml$/.test(f))
  .map((f) => [f, load(readFileSync(join(DIR, f), 'utf8'))]);

const steps = rustCacheSteps(workflows);
// A parse that finds nothing would pass every rule: the warming workflow alone has five.
if (steps.filter((s) => s.file === WARM).length < 4) {
  console.error(`FAIL: found ${steps.length} rust-cache steps, too few in ${WARM}; the parse is wrong.`);
  process.exit(1);
}

const problems = rustCacheProblems(workflows, WARM);
if (problems.length > 0) {
  console.error(`FAIL: ${problems.length} Rust cache problem(s):\n  - ${problems.join('\n  - ')}`);
  process.exit(1);
}
const shared = new Set(steps.map((s) => s.step.with?.['shared-key']).filter(Boolean));
console.log(`check-rust-caches-are-shared-from-master: ${steps.length} rust-cache steps, ${shared.size} shared keys, all written on master.`);

#!/usr/bin/env node
/**
 * A test that exists only when two features are on together runs in no job that turns on one of
 * them. Four of the SDK's VPN tests were like that (2026-12-25): they need `vpn` and
 * `localhost-testing`, one job had the first, others the second, clippy compiled both, and the one
 * step with both runs its tests by exact name. All was green.
 *
 * So each test under `#[cfg(all(feature = "a", feature = "b", ..))]` must be run by a step that has
 * all of them on for its crate, and that does not choose other tests by name. An `#[ignore]`d one
 * must be named by such a step. check-feature-gated-tests-are-compiled.mjs is the one for a single
 * feature, and asks only that it is compiled.
 *
 * It cannot see: a combination made of two nested cfgs, one within `any(..)`, or whether a step's
 * `if` ever lets it run. Browser tests (target_family = "wasm") are left to the
 * steps that name their files.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'js-yaml';
import { combinations, covers, dependencyFeatures, expanded, featureTable, runs, testsIn } from './lib/feature-combinations.mjs';

const root = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..');
const FOLDERS = ['citadel-protocol', 'citadel-internal-service'];

/** Tests no CI machine can run, each with the reason. */
const BY_HAND = {
  a_real_key_enrols_signs_in_and_cannot_be_enrolled_twice: 'a person touches a real security key',
};

function* files(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (['target', 'node_modules', 'vendor'].includes(e.name)) continue;
    if (e.isDirectory()) yield* files(join(dir, e.name));
    else if (e.isFile()) yield join(dir, e.name);
  }
}
/** The nearest folder at or above `dir` whose Cargo.toml is a workspace. */
function workspaceOf(dir) {
  for (let at = dir; at.startsWith(root); at = dirname(at)) {
    if (existsSync(join(at, 'Cargo.toml')) && /^\[workspace\]/m.test(readFileSync(join(at, 'Cargo.toml'), 'utf8'))) return relative(root, at);
  }
  return null;
}
function crateOf(file) {
  for (let dir = dirname(file); dir.startsWith(root) && dir !== root; dir = dirname(dir)) {
    if (!existsSync(join(dir, 'Cargo.toml'))) continue;
    const manifest = readFileSync(join(dir, 'Cargo.toml'), 'utf8');
    const name = manifest.match(/^\[package\][^[]*?^\s*name\s*=\s*"([^"]+)"/m)?.[1];
    if (name) return { dir: relative(root, dir), name, table: featureTable(manifest), workspace: workspaceOf(dir) };
  }
  throw new Error(`${file} is in no crate`);
}

const given = {};
const tests = new Map();
const all = FOLDERS.flatMap((f) => [...files(join(root, f))]);
for (const file of all.filter((f) => f.endsWith('/Cargo.toml'))) {
  for (const [crate, features] of dependencyFeatures(readFileSync(file, 'utf8'))) (given[`${workspaceOf(dirname(file))} ${crate}`] ??= []).push(...features);
}
for (const file of all.filter((f) => f.endsWith('.rs'))) {
  for (const { features, module, body } of combinations(readFileSync(file, 'utf8'))) {
    let texts = [[file, body]];
    if (module) {
      const near = /(?:^|\/)(?:mod|lib|main)\.rs$/.test(file) ? dirname(file) : file.replace(/\.rs$/, '');
      texts = [`${near}/${module}.rs`, `${near}/${module}/mod.rs`].filter(existsSync).map((f) => [f, readFileSync(f, 'utf8')]);
    }
    for (const [path, text] of texts) {
      const crate = crateOf(path);
      const within = relative(join(root, crate.dir), path).split('/');
      if (within[0] === 'benches') continue;
      const target = within[0] === 'tests' ? within[1].replace(/\.rs$/, '') : 'lib';
      for (const t of testsIn(text)) tests.set(`${path} ${t.name}`, { ...t, features, crate: crate.name, dir: crate.dir, workspace: crate.workspace, table: crate.table, target, path: relative(root, path) });
    }
  }
}

const steps = [];
const workflows = join(root, '.github', 'workflows');
for (const file of readdirSync(workflows).filter((f) => /\.ya?ml$/.test(f))) {
  const workflow = load(readFileSync(join(workflows, file), 'utf8'));
  for (const job of Object.values(workflow.jobs ?? {})) {
    for (const step of job.steps ?? []) {
      if (typeof step.run !== 'string') continue;
      const dir = step['working-directory'] ?? job.defaults?.run?.['working-directory'] ?? workflow.defaults?.run?.['working-directory'] ?? '';
      const manifest = step.run.match(/--manifest\s+(\S+\.json)/)?.[1];
      const read = manifest && existsSync(join(root, dir, manifest)) ? JSON.parse(readFileSync(join(root, dir, manifest), 'utf8')) : null;
      const workspace = step.run.match(/--workspace\s+(\S+)/)?.[1];
      const declarers = read?.workspaces?.find((w) => w.dir === workspace)?.declares ?? [];
      for (const text of expanded(step.run, job.strategy?.matrix?.include ?? [])) steps.push(...runs(text, declarers).map((r) => ({ ...r, dir: r.elsewhere ?? dir })));
    }
  }
}

if (tests.size === 0 || steps.length === 0) {
  console.error(`FAIL: ${tests.size} tests under a combination of features and ${steps.length} CI test commands: a zero means this read nothing`);
  process.exit(1);
}
const unrun = [...tests.values()].filter((t) => !steps.some((s) => covers(s, t, t.table, given[`${t.workspace} ${t.crate}`])));
const never = unrun.filter((t) => !(t.name in BY_HAND));
const stale = Object.keys(BY_HAND).filter((name) => !unrun.some((t) => t.name === name));
if (stale.length > 0) {
  console.error(`FAIL: BY_HAND names ${stale.join(', ')}, which is gone or runs in CI`);
  process.exit(1);
}
for (const t of never) console.log(`::error file=${t.path}::${t.name} runs in no CI step: it exists only with ${t.features.join(' and ')} on in ${t.crate}${t.ignored ? ', and is ignored unless named' : ''}`);
if (never.length > 0) {
  console.error(`FAIL: ${never.length} of ${tests.size} tests run nowhere. Turn their features on together in a step that runs the crate, or run them by name in one that has them.`);
  process.exit(1);
}
console.log(`check-feature-combinations-are-run: ${tests.size - unrun.length} tests that need features together are each run by one of ${steps.length} CI test commands; ${unrun.length} by hand only.`);

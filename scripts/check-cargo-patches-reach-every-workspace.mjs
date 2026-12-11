/**
 * Every Cargo workspace that resolves a crate the root manifest patches must carry the same patch.
 *
 * A `[patch.crates-io]` applies only in the workspace that declares it. This repository has
 * several: the root, the Docker server build (whose root manifest is
 * docker/workspace-server/Cargo.docker.toml, copied over Cargo.toml) and deploy/tenant-worker,
 * among others. The wtransport fix (BiagioFesta/wtransport#331: the SERVER closed sessions with
 * H3_EXCESSIVE_LOAD when a client's SETTINGS frame arrived split) went into the root alone at
 * first. The Docker root and the tenant worker already carried the quinn-proto patch, and not
 * this one, so the production server image would have linked the unfixed crate while every build
 * here used the fixed one.
 *
 * The root manifest is the source; each other workspace is checked for an identical entry for
 * every patched crate its lock resolves, and its lock for resolving that crate from the patched
 * source. Submodules are their own repositories with their own patches and are not checked here.
 */
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditWorkspace, patchEntries } from './lib/cargo-patches.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });

const rootPatches = patchEntries(read('Cargo.toml'));
if (rootPatches.size === 0) {
  console.error('FAIL: found no [patch.crates-io] entries in Cargo.toml: the table moved or the parser broke.');
  process.exit(1);
}

const submodules = git('config', '-f', '.gitmodules', '--get-regexp', 'path')
  .split('\n')
  .filter(Boolean)
  .map((line) => line.split(/\s+/)[1]);
const inSubmodule = (path) => submodules.some((s) => path === s || path.startsWith(`${s}/`));

// Each tracked Cargo.lock with the manifest beside it.
const workspaces = git('ls-files', '*Cargo.lock')
  .split('\n')
  .filter((lock) => lock && !inSubmodule(lock))
  .map((lockPath) => {
    const manifestPath = join(dirname(lockPath), 'Cargo.toml');
    return { manifestPath, lockPath };
  })
  .filter(({ manifestPath }) => existsSync(join(ROOT, manifestPath)));

// Each Dockerfile that copies a manifest over the workspace ROOT builds with the root's lock.
const DOCKER_ROOT = /COPY\s+\.?\/?(\S*Cargo\.docker\.toml)\s+\/usr\/src\/app\/Cargo\.toml/g;
let dockerRoots = 0;
for (const dockerfile of git('ls-files', 'docker/*Dockerfile*').split('\n').filter(Boolean)) {
  for (const match of read(dockerfile).matchAll(DOCKER_ROOT)) {
    workspaces.push({ manifestPath: match[1], lockPath: 'Cargo.lock' });
    dockerRoots += 1;
  }
}
if (dockerRoots === 0) {
  console.error('FAIL: found no Dockerfile copying a Cargo.docker.toml over the root Cargo.toml; the COPY moved.');
  process.exit(1);
}

const problems = [];
let checked = 0;
for (const { manifestPath, lockPath } of workspaces) {
  const result = auditWorkspace(rootPatches, {
    manifestPath,
    manifestText: read(manifestPath),
    lockPath,
    lockText: read(lockPath),
  });
  problems.push(...result.problems);
  checked += result.checked;
}

if (problems.length > 0) {
  for (const p of problems) console.error(`::error::${p}`);
  console.error(
    `\nFAIL: ${problems.length} disagreement(s) with the root's [patch.crates-io].\n` +
      'A [patch] reaches only the workspace that declares it: copy the root entry, then relock.',
  );
  process.exit(1);
}

console.log(
  `check-cargo-patches-reach-every-workspace: ${checked} patched-crate resolution(s) across ` +
    `${workspaces.length} workspace(s) (${dockerRoots} Docker root) carry the root's ` +
    `${rootPatches.size} patch(es).`,
);

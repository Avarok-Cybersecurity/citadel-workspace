#!/usr/bin/env node
/**
 * No image CI pulls comes from Docker Hub: Dockerfiles, compose files, workflow services and
 * containers, and every `docker run|create|pull` in a workflow, action or script name a GHCR copy
 * that .github/workflows/copy-ci-base-images.yml makes, by that digest. The rule is in
 * scripts/lib/ci-base-images.mjs.
 *
 * Node 18-compatible and dependency-free, like the other workflow gates: it reads text.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COPY_WORKFLOW, baseImageOffences } from './lib/ci-base-images.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
if (!existsSync(join(ROOT, COPY_WORKFLOW))) {
  console.error(`::error::${COPY_WORKFLOW} is missing -- no GHCR copy can be proven`);
  process.exit(1);
}
// Prose may name an image without pulling it; lock files and fixtures are not CI's.
const SKIP = /(^|\/)(node_modules|docs?|fixtures|__tests__)\/|\.test\.mjs$|(^|\/)pnpm-lock\.yaml$/;
const read = (p) => /(^|\/)Dockerfile(\.[^/]+)?$/.test(p) || /\.(ya?ml|sh)$/.test(p);
const files = Object.fromEntries(
  execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 })
    .split('\0')
    .filter((p) => p && read(p) && !SKIP.test(p))
    .map((p) => [p, readFileSync(join(ROOT, p), 'utf8')]),
);
if (!Object.keys(files).some((p) => /Dockerfile/.test(p)) || !Object.keys(files).some((p) => p.startsWith('.github/workflows/'))) {
  console.error('::error::no tracked Dockerfiles or workflows found -- this gate is looking in the wrong place');
  process.exit(1);
}
const offences = baseImageOffences(files, readFileSync(join(ROOT, COPY_WORKFLOW), 'utf8'));
for (const o of offences) console.error(`::error file=${o.path}::${o.ref} ${o.why}`);
if (offences.length > 0) process.exit(1);
console.log(`${Object.keys(files).length} files: every image CI pulls is a GHCR copy the workflow makes, by digest.`);

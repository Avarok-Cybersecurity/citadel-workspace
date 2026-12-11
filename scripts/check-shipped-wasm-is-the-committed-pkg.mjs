#!/usr/bin/env node
/**
 * The WASM a page is tested with, published with or deployed with is the committed package, byte
 * for byte (lib/shipped-wasm.mjs says why). Run over the integration stack's files (ci-stack.sh),
 * the production bundle and image (validate.yml, publish-images.yml) and the bundle a deploy
 * uploads (build-ui.sh). wasm-rebuild-diff separately proves the committed package is its source's.
 *
 * Usage: check-shipped-wasm-is-the-committed-pkg.mjs --expect client[,agent] <dir>...
 *
 * The reference is the commit's copy, not the work tree's, which a local rebuild overwrites.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACKAGES, packageOf, shippedWasmFailures } from './lib/shipped-wasm.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const git = (...args) => execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8' }).trim();

const [flag, list, ...dirs] = process.argv.slice(2);
const expected = (list ?? '').split(',');
if (flag !== '--expect' || dirs.length === 0 || !expected.every((name) => Object.hasOwn(PACKAGES, name))) {
  console.error(`usage: check-shipped-wasm-is-the-committed-pkg.mjs --expect <${Object.keys(PACKAGES).join('|')}>[,...] <dir>...`);
  process.exit(2);
}

const committed = Object.fromEntries(expected.map((name) => [name, git('rev-parse', `HEAD:${PACKAGES[name].committed}`)]));
const shipped = dirs.map((dir) => ({
  dir,
  files: readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && !(e.parentPath ?? e.path).split('/').includes('node_modules') && packageOf(e.name) !== undefined)
    .map((e) => join(e.parentPath ?? e.path, e.name))
    .map((path) => ({ path, pkg: packageOf(path.split('/').pop()), blob: git('hash-object', '--no-filters', resolve(path)) })),
}));
const failures = shippedWasmFailures(committed, shipped);
if (failures.length > 0) {
  console.error(`FAIL: a page would run a WASM package other than the committed one:\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
for (const { files } of shipped) for (const f of files) console.log(`ok ${f.pkg} ${f.blob.slice(0, 12)} ${f.path}`);

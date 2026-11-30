#!/usr/bin/env node
/**
 * Nothing new outside Citadel Docs reaches into it.
 *
 * Docs is leaving the app for its own repository and the App Registry
 * (docs/plans/citadel-apps-encapsulation.md). Every file outside its trees (docs-boundary-core.mjs,
 * DOCS_TREES) that names a Docs module, by any import including a type-only one, is a mount point
 * the move has to cut. Those that exist are recorded in scripts/docs-boundary.baseline.json; a new
 * one fails, and one that has gone fails until the smaller baseline is recorded with --write and
 * committed, so the list only shrinks. A type the stack needs belongs in a stack module
 * (src/lib/host-ports/ and its neighbours), not in Docs.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareToBaseline, crossings } from './docs-boundary-core.mjs';

const APP = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE = resolve(APP, 'scripts', 'docs-boundary.baseline.json');
const SOURCE = /\.(ts|tsx|js|jsx|mjs)$/;

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : walk(path);
    return SOURCE.test(entry.name) ? [relative(APP, path).split(sep).join('/')] : [];
  });
}

const files = walk(join(APP, 'src'));
if (files.length < 500) {
  console.error(`FAIL: read only ${files.length} source files under src/; the tree moved and this gate examined nothing.`);
  process.exit(1);
}
const found = crossings(Object.fromEntries(files.map((file) => [file, readFileSync(join(APP, file), 'utf8')])));
const total = Object.values(found).reduce((n, into) => n + into.length, 0);

if (process.argv.includes('--write')) {
  writeFileSync(BASELINE, `${JSON.stringify(found, null, 2)}\n`);
  console.log(`Recorded ${total} import(s) into Docs from ${Object.keys(found).length} file(s).`);
  process.exit(0);
}

const { added, removed } = compareToBaseline(found, JSON.parse(readFileSync(BASELINE, 'utf8')));
if (added.length > 0) {
  console.error('FAIL: a file outside Citadel Docs now imports from it. Take the type or helper from a stack module, or put it in one:');
  for (const pair of added) console.error(`  - ${pair}`);
  process.exit(1);
}
if (removed.length > 0) {
  console.error('FAIL: imports into Docs were removed; record the smaller baseline so they cannot come back:');
  for (const pair of removed) console.error(`  - ${pair}`);
  console.error('  node scripts/check-docs-boundary.mjs --write, then commit scripts/docs-boundary.baseline.json');
  process.exit(1);
}
console.log(`Docs boundary: no new import into Docs (${files.length} source files examined; ${total} recorded import(s) from ${Object.keys(found).length} file(s)).`);

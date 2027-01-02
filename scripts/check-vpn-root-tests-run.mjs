#!/usr/bin/env node
/**
 * Every root test file of the VPN helper is run by the pull request's job and by a lane's own.
 * Pure rules: scripts/lib/vpn-root-tests-run.mjs.
 *
 * Usage: node scripts/check-vpn-root-tests-run.mjs
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rootTestFindings } from './lib/vpn-root-tests-run.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIR = 'citadel-internal-service/citadel-vpn-helper/tests';
const read = (file) => readFileSync(join(ROOT, file), 'utf8');
const tests = readdirSync(join(ROOT, DIR))
  .filter((f) => /^(linux|macos)_.*\.rs$/.test(f))
  .map((f) => ({ name: f.replace(/\.rs$/, ''), text: read(`${DIR}/${f}`) }));
const workflows = [
  { file: '.github/workflows/validate.yml', systems: ['linux', 'macos'] },
  { file: '.github/workflows/vpn-root-tests.yml', systems: ['linux'] },
].map((w) => ({ ...w, text: read(w.file) }));
const findings = rootTestFindings(tests, workflows);
for (const finding of findings) console.error(`::error::${finding}`);
if (findings.length === 0) console.log(`check-vpn-root-tests-run: ${tests.length} files, each run`);
process.exit(findings.length > 0 ? 1 : 0);

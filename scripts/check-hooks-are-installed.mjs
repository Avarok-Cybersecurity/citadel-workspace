#!/usr/bin/env node
/**
 * This clone has its tracked hooks switched on.
 *
 * About 190 of 344 CI failures in thirty days were gates preflight already runs -- fmt, clippy,
 * file length, own-code type errors -- that nobody ran before pushing. A tracked hook does
 * nothing until `core.hooksPath` points at it, and git says nothing when it does not: the parent
 * documented `git config core.hooksPath .githooks` and nobody had run it, so its pre-push hook
 * had never fired once.
 *
 * The root `prepare` script installs them (npm runs it on install). They judge every folded
 * directory too (scripts/folded-sources.json), so there is one set. Git also silently skips a hook
 * that is not executable, so the mode is checked too.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const HOOKS = '.githooks';

const dir = join(ROOT, HOOKS);
if (!existsSync(dir)) {
  console.error(`FAIL: this checkout tracks no ${HOOKS}/.`);
  process.exit(1);
}

let configured = '';
try {
  configured = execFileSync('git', ['config', '--get', 'core.hooksPath'], { cwd: ROOT, encoding: 'utf8' }).trim();
} catch {
  // git config exits 1 when the key is unset, which is the problem reported below.
}

const problems = [];
if (configured !== HOOKS) {
  problems.push(`core.hooksPath is ${configured ? `'${configured}'` : 'unset'}, so the tracked hooks never run.\n` +
    `      fix: npm install (the root prepare script sets it), or: git config core.hooksPath ${HOOKS}`);
}
const hooks = readdirSync(dir);
for (const hook of hooks) {
  if ((statSync(join(dir, hook)).mode & 0o111) === 0) {
    problems.push(`${HOOKS}/${hook} is not executable, and git skips it without a word.\n      fix: chmod +x ${HOOKS}/${hook} and commit the mode`);
  }
}

if (problems.length > 0) {
  console.error('Hooks are not installed:\n');
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error('\nThe escape hatch for one commit or push is `--no-verify`; there is no other.');
  process.exit(1);
}
console.log(`Hooks installed: ${hooks.length} hook files in ${HOOKS}/, all executable.`);

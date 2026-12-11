#!/usr/bin/env node
/**
 * Every tracked shell script must parse.
 *
 * #421's first push carried a quoting mistake (an apostrophe in a `${1:?...}` message) that only
 * the CI job running the script reported. `<shell> -n` reads a script without running it, in
 * milliseconds. It covers the sourced libraries too (scripts/lib/*.sh), which no job runs by name.
 *
 * Each script is read by the shell its shebang names; a sourced one with no shebang, by bash.
 */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { trackedShellScripts } from './lib/shell-scripts.mjs';

/** What the shell says about a script it cannot parse, or null. */
export function syntaxError(shell, text) {
  const run = spawnSync(shell, ['-n'], { input: text, encoding: 'utf8' });
  if (run.error) throw new Error(`cannot run ${shell}: ${run.error.message}`);
  return run.status === 0 ? null : run.stderr.trim() || `${shell} -n exited ${run.status}`;
}

function main() {
  const scripts = trackedShellScripts(join(import.meta.dirname, '..'));
  const sourced = scripts.filter((s) => s.sourced).length;
  if (scripts.length < 50 || sourced === 0) {
    console.error(`found ${scripts.length} shell script(s), ${sourced} of them sourced; expected at least 50 and 1. Has the listing changed?`);
    process.exit(1);
  }
  const bad = scripts.map((s) => [s, syntaxError(s.shell, s.text)]).filter(([, error]) => error !== null);
  if (bad.length > 0) {
    console.error('These shell scripts do not parse:');
    for (const [s, error] of bad) console.error(`  ${s.path} (${s.shell} -n)\n    ${error.replaceAll('\n', '\n    ')}`);
    process.exit(1);
  }
  console.log(`shell syntax: ${scripts.length} tracked script(s) parse, ${sourced} of them sourced libraries.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();

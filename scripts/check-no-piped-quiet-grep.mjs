#!/usr/bin/env node
/**
 * No `cmd | grep -q` where pipefail is on: in a bash script that sets it, or a workflow or action
 * step that sets it or runs `shell: bash`. lib/piped-quiet-grep.mjs says why. Grep a captured
 * string instead: `grep -q PATTERN <<<"$(cmd)"`.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib/remap-paths.mjs';
import { quietGrepLines, runSteps, shellRunsPipefail, stepRunsPipefail } from './lib/piped-quiet-grep.mjs';

let load;
try {
  ({ load } = await import('js-yaml'));
} catch {
  console.error('check-no-piped-quiet-grep: js-yaml is not installed (run npm ci), so no workflow was read.');
  process.exit(1);
}
const tracked = (...globs) => execFileSync('git', ['ls-files', '-z', '--', ...globs], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter(Boolean);
const found = [];
const scripts = tracked('*.sh');
for (const path of scripts) {
  const text = readFileSync(join(ROOT, path), 'utf8');
  if (shellRunsPipefail(text)) for (const hit of quietGrepLines(text)) found.push(`${path}:${hit.line}: ${hit.text}`);
}
const yamls = tracked('.github/workflows/*.yml', '.github/workflows/*.yaml', '.github/actions/*/action.yml', '.github/actions/*/action.yaml');
let steps = 0;
for (const path of yamls) {
  for (const step of runSteps(load(readFileSync(join(ROOT, path), 'utf8')))) {
    steps++;
    if (stepRunsPipefail(step.run, step.shell)) for (const hit of quietGrepLines(step.run)) found.push(`${path} (${step.where}): ${hit.text}`);
  }
}
if (found.length > 0) {
  console.error(`A pipe into a quiet grep under pipefail reads a match as a failure when grep exits first (SIGPIPE, 141).\nGrep a captured string instead: grep -q PATTERN <<<"$(cmd)"\n${found.map((f) => `  ${f}`).join('\n')}`);
  process.exit(1);
}
console.log(`check-no-piped-quiet-grep: ${scripts.length} shell scripts and ${steps} run steps in ${yamls.length} workflow/action files read; no piped quiet grep under pipefail.`);
